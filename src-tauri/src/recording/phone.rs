#[cfg(test)]
#[path="phone_tests.rs"]
mod tests;

use super::{clock::{now, SECOND}, engine::Output as Settings, feed::{lock, AudioFeed, Failure, Reason, VideoFeed}, phone_sound::{self, Packet}, platform::decode::Decoder, usage::{timed, Stage}};
use std::sync::Arc;
use aes_gcm::{Aes256Gcm, KeyInit, Nonce, aead::{Aead, Payload}};
use base64::{Engine as _, engine::general_purpose::URL_SAFE_NO_PAD};
use reqwest::blocking::Client;
use serde::Serialize;
use serde_json::{json, Value};
use std::{net::{Ipv4Addr, SocketAddr, UdpSocket}, sync::{Mutex, mpsc::{sync_channel, Receiver, SyncSender, TrySendError}, atomic::{AtomicBool, AtomicI64, Ordering::Relaxed}}, time::{Instant, Duration, UNIX_EPOCH}};
use str0m::{Rtc, Candidate, Input, Output, Event, change::{SdpAnswer, SdpPendingOffer}, media::{Direction,MediaKind,Mid}, net::{Protocol,Receive}, rtp::Extension, channel::ChannelId};

const HOST: &str = "https://minividcut-pair.zionstack.com";
const OFFLINE: &str = "Pairing needs internet access. Check your connection and try again.";
const EXPIRED: &str = "Pairing expired. Get a new code.";
const NETWORK: &str = "Connect both devices to the same private Wi-Fi. Guest networks may block video. Try your phone’s hotspot and allow MiniVidCut through your firewall.";
const VIDEO: &str = "Could not receive H.264. Try Safari or Chrome and reconnect the phone.";
const LOST: &str = "Phone disconnected. Keep its camera page open and reconnect.";
type Result<T> = std::result::Result<T, &'static str>;

/// The only sizes a phone is ever asked for. A tile nudged a few pixels wider must not make
/// the sender change size, which costs a keyframe, so the ask climbs in steps.
const STEPS: [u32; 6] = [360, 540, 720, 1080, 1440, 2160];
/// The least a phone in the picture is asked for. A tile drawn exactly to size loses nothing
/// below this, but a crop, a zoom or a layout change shows it at once, and a phone scales its
/// own picture down far better than the computer can bring one back up.
const LEAST: u32 = 720;
const RECEIVE_BUFFER: usize = 4 * 1024 * 1024;
/// Frames waiting for the decoder. More than this and it has fallen behind: the backlog is
/// dropped and the phone asked for a fresh keyframe, so the picture catches up.
const QUEUE: usize = 8;
/// Sound packets waiting for theirs, a second of them.
const SOUNDS: usize = 50;
/// The longest message a phone may send. Its answer to being asked for sound is the largest.
const LETTER: usize = 16 * 1024;
/// This many backlogs within `STRUGGLE` means the computer cannot decode what it is sent.
const BACKLOGS: usize = 4;
const STRUGGLE: Duration = Duration::from_secs(10);

#[derive(Clone, Copy, PartialEq, Serialize)]
struct Profile {
    /// The size the layout needs, which is what a phone set to match the recording sends.
    width:u32, height:u32, fps:u32, bitrate:u32,
    /// The most, by its short side, that a phone set to its best may send. A camera often
    /// has more to give than the layout needs, and it shows in a crop or a zoom.
    most:u32,
    /// Nothing larger than this, whatever the phone is set to: the computer fell behind.
    limit:u32,
    /// The way to hold the phone so it fills its place, or empty when either will do.
    hold:&'static str,
}

/// What the layout asks of one phone.
#[derive(Clone, Copy)]
pub(super) struct Need {
    /// How much of the frame's own height it has to fill, or zero when it is hidden.
    pub share:f64,
    /// Width over height of its place, when it has one and has not been turned by hand.
    pub shape:Option<f64>,
    /// How many phones are in the picture. They share the Wi-Fi and this computer.
    pub phones:usize,
}
impl Need {
    pub const WHOLE:Self=Self{share:1.0,shape:None,phones:1};
}

impl Profile {
    /// `share` is how much of the frame's own height this phone has to fill. A quarter of the
    /// frame is asked for a quarter of the picture: the rest would be encoded on a phone that
    /// gets hot, carried over the Wi-Fi and decoded here, all to be thrown away on the way
    /// into a small tile. With four phones in a grid that is the difference between holding
    /// the take and dropping frames.
    fn new(output: &Settings, need: Need) -> Self {
        let share = need.share;
        let full = output.resolution.min(2160);
        let wanted = (f64::from(full) * share.clamp(0.0, 1.0)).ceil() as u32;
        // A phone in no tile is only a thumbnail in the list, so it keeps the smallest size.
        let wanted = if share > 0.0 { wanted.max(LEAST) } else { wanted };
        let short = STEPS.into_iter().find(|step| *step >= wanted).unwrap_or(2160).min(full);
        let long = short*16/9;
        let (width,height) = if output.portrait {(short,long)} else {(long,short)};
        let fps=output.fps;
        // 10 Mb/s at 1080p30: a phone's hardware encoder at 6 smeared fine detail and motion.
        let bitrate = (10_000_000u64 * u64::from(short).pow(2) * u64::from(fps) / (1080*1080*30)).min(24_000_000) as u32;
        let most = if share > 0.0 { short.max(match need.phones {0|1=>2160,2=>1440,_=>1080}) } else { short };
        let hold = match need.shape { Some(shape) if shape>=1.2=>"landscape", Some(shape) if shape<=0.8=>"portrait", _=>"" };
        Self {width,height,fps,bitrate,most,limit:2160,hold}
    }
}

struct Secret { room:String, key:[u8;32] }
impl Secret {
    fn new() -> Result<Self> {
        let mut bytes=[0;48];
        getrandom::fill(&mut bytes).map_err(|_| "Could not generate a pairing key.")?;
        let room=bytes[..16].iter().map(|b| b"abcdefghijklmnopqrstuvwxyz234567"[(b&31) as usize] as char).collect();
        Ok(Self {room,key:bytes[16..].try_into().unwrap()})
    }
    fn path(&self,slot:char)->String{format!("/r/{}/{slot}",self.room)}
    fn seal(&self,slot:char,message:&[u8])->Result<Vec<u8>>{
        let mut iv=[0;12];
        getrandom::fill(&mut iv).map_err(|_|EXPIRED)?;
        let cipher=Aes256Gcm::new((&self.key).into());
        let mut packet=iv.to_vec();
        packet.extend(cipher.encrypt(Nonce::from_slice(&iv),Payload{msg:message,aad:self.path(slot).as_bytes()}).map_err(|_|EXPIRED)?);
        if packet.len()>4096 {return Err("Pairing data is too large. Disconnect unused VPNs.");}
        Ok(packet)
    }
    fn read(&self,slot:char,packet:&[u8])->Result<Vec<u8>>{
        if !(28..=4096).contains(&packet.len()){return Err(EXPIRED)}
        Aes256Gcm::new((&self.key).into()).decrypt(Nonce::from_slice(&packet[..12]),Payload{msg:&packet[12..],aad:self.path(slot).as_bytes()}).map_err(|_|EXPIRED)
    }
}

fn client()->Result<Client>{
    Client::builder().redirect(reqwest::redirect::Policy::none()).connect_timeout(Duration::from_secs(6)).timeout(Duration::from_secs(30)).build().map_err(|_|OFFLINE)
}

/// The longest a picture may take from the phone and still be placed by when it was captured.
pub(super) const SLOWEST:i64=SECOND;

/// Held by the source, independent of whether the Record tab is visible.
pub(super) struct Link {
    pub feed:Arc<VideoFeed>,
    /// The phone's microphone. Silent until it is unmuted on the phone.
    pub sound:Arc<AudioFeed>,
    /// The microphone is on, as the phone last said.
    pub unmuted:AtomicBool,
    /// Ask the phone to mute itself again, and why.
    hush:Mutex<Option<&'static str>>,
    secret:Secret,
    profile:Mutex<Profile>,
    pub recording:AtomicBool,
    /// This phone has put a frame into the take that is running. Latched, because a
    /// stall must not reopen the shrink guard below.
    contributed:AtomicBool,
    /// The phone has told us it is working hard. Said on this screen too, so the person
    /// at the computer can lower the size before the picture softens.
    pub strained:AtomicBool,
    pub latency:AtomicI64,
    created:Instant,
}

impl Link {
    fn new(feed:Arc<VideoFeed>,secret:Secret,profile:Profile)->Self{
        Self{feed,secret,profile:Mutex::new(profile),
            // A muted microphone delivers nothing, and that is not a fault.
            sound:Arc::new(AudioFeed{steady:false,..AudioFeed::default()}),
            unmuted:AtomicBool::new(false),hush:Mutex::new(None),recording:AtomicBool::new(false),contributed:AtomicBool::new(false),
            strained:AtomicBool::new(false),latency:AtomicI64::new(0),created:Instant::now()}
    }

    #[cfg(test)]
    pub(super) fn fake(feed: Arc<VideoFeed>, output: &Settings) -> Arc<Self> {
        let link=Self::new(feed,Secret::new().unwrap(),Profile::new(output,Need::WHOLE));
        link.latency.store(SECOND/4,Relaxed);
        Arc::new(link)
    }

    /// The most a phone set to its best may send, and how it should be held.
    #[cfg(test)]
    pub(super) fn offered(&self)->(u32,&'static str){ let it=*lock(&self.profile); (it.most,it.hold) }

    /// Mutes the phone from here. `why` is shown on it, unless it is empty.
    pub fn hush(&self,why:&'static str){
        if !self.unmuted.swap(false,Relaxed) {return}
        *lock(&self.hush)=Some(why);
    }

    /// The size the phone is being asked for, so a test can check that we never ask for
    /// pixels we are about to throw away.
    #[cfg(test)]
    pub(super) fn asked(&self)->(u32,u32,u32){ let it=*lock(&self.profile); (it.width,it.height,it.fps) }

    pub fn room(&self)->&str{&self.secret.room}
    pub fn url(&self)->String{format!("https://minividcut.zionstack.com/phone/#{}.{}",self.room(),URL_SAFE_NO_PAD.encode(self.secret.key))}
    /// Asks the phone for the size its tile actually needs. Changing size mid-take costs the
    /// sender a keyframe and shows as a step in the picture, so while the recorder is running
    /// the ask only ever grows: a layout somebody is still playing with must never soften what
    /// is already being written.
    pub fn configure(&self,settings:&Settings,need:Need,recording:bool){
        // A phone that has not sent a frame into this take has nothing to soften yet, so one
        // paired in the middle of a shoot still settles straight to the size of its tile.
        // Once it has sent one, a stall must not reopen the guard: coming back smaller
        // would cost a keyframe and show as a step in what is already being written.
        if !recording {
            self.contributed.store(false,Relaxed);
        } else if self.feed.line.status(true)==super::feed::Status::Live {
            self.contributed.store(true,Relaxed);
        }
        let settled=recording && self.contributed.load(Relaxed);
        let next=Profile::new(settings,need);
        let mut profile=lock(&self.profile);
        let (most,hold)=(next.most.max(profile.most),next.hold);
        if !settled || next.height>profile.height || next.fps>profile.fps { *profile=next; }
        if settled { (profile.most,profile.hold)=(most,hold); }
    }
    pub fn code(&self)->Result<String>{
        if self.feed.line.stopping() || self.created.elapsed().as_secs()>=120 || self.feed.line.status(true)!=super::feed::Status::Opening {return Err(EXPIRED)}
        let body=json!({"room":self.room(),"key":URL_SAFE_NO_PAD.encode(self.secret.key)});
        let response=client()?.post(format!("{HOST}/code")).header("Content-Type","application/json").body(body.to_string()).send().map_err(|_|OFFLINE)?;
        if !response.status().is_success(){return Err("Code unavailable. Scan the QR code instead.")}
        let data:Value=serde_json::from_reader(response).map_err(|_|EXPIRED)?;
        data["code"].as_str().filter(|s|s.len()==6 && s.bytes().all(|b|b.is_ascii_digit())).map(String::from).ok_or(EXPIRED)
    }
    pub fn prepare(settings:&Settings)->Result<Arc<Self>>{
        let link=Arc::new(Self::new(VideoFeed::new(true),Secret::new()?,Profile::new(settings,Need::WHOLE)));
        let shared=link.clone();
        let (ready,wait)=std::sync::mpsc::sync_channel(1);
        std::thread::Builder::new().name("phone-camera".into()).spawn(move||{
            let result=(||{
                let mut peer=Peer::new()?;
                let client=client()?;
                let offer=peer.offer(*lock(&shared.profile))?;
                let body=shared.secret.seal('a',offer.as_bytes())?;
                let response=client.put(format!("{HOST}{}",shared.secret.path('a'))).timeout(Duration::from_secs(10)).body(body).send().map_err(|_|OFFLINE)?;
                if !response.status().is_success(){return Err("Pairing unavailable. Wait a minute and try again.")}
                ready.send(Ok(())).map_err(|_|EXPIRED)?;
                let answer=shared.answer(&client)?;
                peer.receive(&shared, &answer)
            })();
            if let Err(message)=result {
                let _=ready.try_send(Err(message));
                let failure=Failure{reason:if shared.latency.load(Relaxed)>0{Reason::Lost}else{Reason::Failed}, message:message.into()};
                shared.sound.line.fail(failure.clone());
                shared.feed.line.fail(failure);
            }
            shared.unmuted.store(false,Relaxed);
            shared.sound.line.close(Ok(()));
            shared.feed.line.close(Ok(()));
        }).map_err(|_|VIDEO)?;
        wait.recv().map_err(|_|VIDEO)??;
        Ok(link)
    }
    fn answer(&self,client:&Client)->Result<String>{
        use std::io::Read;
        while !self.feed.line.stopping() && self.created.elapsed()<Duration::from_secs(120) {
            let response=client.get(format!("{HOST}{}",self.secret.path('b'))).send().map_err(|_|OFFLINE)?;
            if response.status().as_u16()==404{continue}
            if !response.status().is_success(){return Err(OFFLINE)}
            let mut packet=Vec::new();
            response.take(4097).read_to_end(&mut packet).map_err(|_|OFFLINE)?;
            if self.created.elapsed().as_secs()>=120 || self.feed.line.stopping(){return Err(EXPIRED)}
            let answer:Value=serde_json::from_slice(&self.secret.read('b',&packet)?).map_err(|_|EXPIRED)?;
            return answer["sdp"].as_str().map(String::from).ok_or(VIDEO)
        }
        Err(EXPIRED)
    }
}

struct Peer {
    socket:UdpSocket,
    addresses:Vec<(Ipv4Addr,Ipv4Addr)>,
    rtc:Rtc,
    pending:Option<SdpPendingOffer>,
    control:Option<ChannelId>,
    /// The phone's microphone, once it has been unmuted, and the offer it has yet to answer.
    voice:Option<Mid>,
    asked:Option<SdpPendingOffer>,
}

impl Peer {
    fn new()->Result<Self>{
        let socket=UdpSocket::bind((Ipv4Addr::UNSPECIFIED,0)).map_err(|_|NETWORK)?;
        // A 1080p keyframe is larger than the 64 KB Windows gives a socket. What overflows is
        // lost, the phone is asked for another keyframe, and it lowers its rate for the loss.
        let _=socket2::SockRef::from(&socket).set_recv_buffer_size(RECEIVE_BUFFER);
        let port=socket.local_addr().map_err(|_|NETWORK)?.port();
        let mut config=Rtc::builder().clear_codecs().set_extension(7,Extension::AbsoluteCaptureTime);
        // High profile first: the phone takes the first it can send, and High holds more
        // detail than Constrained Baseline at the same rate.
        config.codec_config().add_h264(114.into(),Some(115.into()),true,0x640033);
        config.codec_config().add_h264(108.into(),Some(109.into()),true,0x42e033);
        config.codec_config().enable_opus(true,false);
        let mut rtc=config.build(Instant::now());
        let mut addresses=Vec::new();
        for interface in if_addrs::get_if_addrs().map_err(|_|NETWORK)? {
            let if_addrs::IfAddr::V4(a)=interface.addr else {continue};
            if !a.ip.is_private() || a.netmask.is_unspecified() {continue}
            if rtc.add_local_candidate(Candidate::host((a.ip,port).into(),"udp").map_err(|_|NETWORK)?).is_some(){
                addresses.push((a.ip,a.netmask));
            }
            if addresses.len()==6{break}
        }
        if addresses.is_empty(){return Err(NETWORK)}
        Ok(Self{socket,addresses,rtc,pending:None,control:None,voice:None,asked:None})
    }
    fn local(&self,remote:SocketAddr)->Option<SocketAddr>{
        let SocketAddr::V4(remote)=remote else{return None};
        if !remote.ip().is_private(){return None}
        let &(ip,_)=self.addresses.iter().find(|(ip,mask)| (u32::from(*ip)^u32::from(*remote.ip()))&u32::from(*mask)==0)?;
        Some((ip,self.socket.local_addr().ok()?.port()).into())
    }
    fn offer(&mut self,profile:Profile)->Result<String>{
        let mut api=self.rtc.sdp_api();
        api.add_media(MediaKind::Video,Direction::RecvOnly,None,None,None);
        api.add_channel("control".into());
        let (offer,pending)=api.apply().ok_or(VIDEO)?;
        self.pending=Some(pending);
        let name=std::env::var("COMPUTERNAME").unwrap_or_else(|_|"MiniVidCut".into());
        Ok(json!({"sdp":offer.to_sdp_string(),"profile":profile,"name":name}).to_string())
    }
    fn receive(&mut self,link:&Link,answer:&str)->Result<()>{
        if !answer.contains("H264/90000") || !answer.contains("a=sendonly"){return Err(VIDEO)}
        let answer=SdpAnswer::from_sdp_string(answer).map_err(|_|VIDEO)?;
        self.rtc.sdp_api().accept_answer(self.pending.take().ok_or(EXPIRED)?,answer).map_err(|_|VIDEO)?;
        // Decoding runs beside the network loop, never inside it. A packet read late looks to
        // the phone like a crowded network, and it answers by sending a softer picture.
        let (frames,queue)=sync_channel(QUEUE);
        let (opened,open)=sync_channel(1);
        let (sounds,heard)=sync_channel(SOUNDS);
        std::thread::scope(|scope|{
            std::thread::Builder::new().name("phone-sound".into()).spawn_scoped(scope,move||phone_sound::play(&link.sound,heard)).map_err(|_|VIDEO)?;
            std::thread::Builder::new().name("phone-decode".into()).spawn_scoped(scope,move||decode(link,queue,opened)).map_err(|_|VIDEO)?;
            open.recv().map_err(|_|VIDEO)??;
            // Dropping the queue ends the decoder, and the scope waits for it.
            self.run(link,frames,sounds)
        })
    }

    /// Asks for the microphone over the open connection. It is not part of the pairing, so a
    /// phone that is never unmuted is never asked, and an older camera page still pairs.
    fn listen(&mut self) {
        if self.voice.is_some() || self.asked.is_some() {return}
        let mut api=self.rtc.sdp_api();
        let mid=api.add_media(MediaKind::Audio,Direction::RecvOnly,None,None,None);
        let Some((offer,pending))=api.apply() else {return};
        (self.voice,self.asked)=(Some(mid),Some(pending));
        self.send(json!({"type":"offer","sdp":offer.to_sdp_string()}));
    }

    fn heard(&mut self,link:&Link,msg:&Value) {
        let Some(pending)=self.asked.take() else {return};
        let answer=msg["sdp"].as_str().and_then(|sdp|SdpAnswer::from_sdp_string(sdp).ok());
        if !answer.is_some_and(|answer|self.rtc.sdp_api().accept_answer(pending,answer).is_ok()) {
            // The picture does not depend on it, so only the microphone is given up.
            link.hush("The microphone could not be connected.");
        }
    }

    fn keyframe(&mut self,mid:Mid){
        if let Some(mut writer)=self.rtc.writer(mid){
            let _=writer.request_keyframe(None,str0m::media::KeyframeRequestKind::Pli);
        }
    }

    fn send(&mut self, msg:Value) {
        if let Some(mut channel)=self.control.and_then(|id|self.rtc.channel(id)) {
            let _=channel.write(false,msg.to_string().as_bytes());
        }
    }

    fn run(&mut self,link:&Link,frames:SyncSender<(Arc<[u8]>,i64)>,sounds:SyncSender<Packet>)->Result<()>{
        // The decoder fell behind and dropped its backlog: nothing but a keyframe decodes now.
        let mut skipping=false;
        let mut asked=Instant::now();
        let mut clock=SyncClock::default();
        let (mut seen,mut spoken)=(Anchor::default(),Anchor::default());
        let mut limit=2160;
        let mut backlogs:Vec<Instant>=Vec::new();
        let mut buf=[0u8;65536];
        let mut ping=Instant::now();
        let mut last=Instant::now();
        let mut sent=None;
        let mut recording=None;
        let mut started=false;
        while self.rtc.is_alive() {
            if link.feed.line.stopping(){ self.send(json!({"type":"stop"})); }
            if self.control.is_some() && !link.feed.line.stopping() {
                let mut profile=*lock(&link.profile);
                profile.limit=limit;
                if sent!=Some(profile) {
                    let mut message=json!(profile);
                    message["type"]=json!("profile");
                    self.send(message);
                    sent=Some(profile);
                }
                let hush=lock(&link.hush).take();
                if let Some(why)=hush { self.send(json!({"type":"sound","on":false,"why":why})); }
                let active=link.recording.load(Relaxed);
                if recording!=Some(active){
                    self.send(json!({"type":"recording","active":active}));
                    recording=Some(active);
                }
                if Instant::now()>=ping {
                    clock.ping=now();
                    self.send(json!({"type":"ping","id":clock.ping}));
                    ping=Instant::now()+Duration::from_secs(2);
                }
            }
            if last.elapsed()>Duration::from_secs(if started{12}else{20}){return Err(if started{LOST}else{NETWORK})}
            let deadline=loop {
                match self.rtc.poll_output().map_err(|_|LOST)? {
                    Output::Timeout(deadline)=>break deadline,
                    Output::Transmit(tx)=>{
                        if self.local(tx.destination).is_some(){let _=self.socket.send_to(&tx.contents,tx.destination);}
                    }
                    Output::Event(Event::ChannelOpen(id,label)) if label=="control"=>self.control=Some(id),
                    Output::Event(Event::ChannelClose(id)) if Some(id)==self.control=>return Err(LOST),
                    Output::Event(Event::ChannelData(data)) if Some(data.id)==self.control && data.data.len()<LETTER=>{
                        if let Ok(msg)=serde_json::from_slice::<Value>(&data.data) {
                            match msg["type"].as_str(){
                                Some("stop")=>return Err(LOST),
                                Some("pong")=>clock.pong(&msg),
                                Some("strain")=>link.strained.store(msg["high"].as_bool().unwrap_or(false),Relaxed),
                                // A phone whose screen does not turn says so when it is held sideways.
                                Some("camera")=>link.feed.tilt.store((msg["turn"].as_u64().unwrap_or(0)%4) as u8,Relaxed),
                                Some("sound")=>{
                                    let on=msg["on"]==json!(true);
                                    link.unmuted.store(on,Relaxed);
                                    if on {self.listen()}
                                }
                                Some("answer")=>self.heard(link,&msg),
                                _=>{}
                            }
                        }
                    }
                    Output::Event(Event::MediaData(packet)) if Some(packet.mid)==self.voice=>{
                        // Late sound is worth nothing, so a full queue simply drops it.
                        let (time,place)=(clock.capture(&packet,&mut spoken),place(&packet));
                        if link.unmuted.load(Relaxed) {let _=sounds.try_send((packet.data,time,place));}
                    }
                    Output::Event(Event::MediaData(frame))=>{
                        let keyframe=frame.is_keyframe();
                        if !frame.contiguous || (!started && !keyframe) {
                            self.keyframe(frame.mid);
                            asked=Instant::now();
                            // What follows a gap is drawn on a picture that never came, so it is
                            // left out until a whole one arrives.
                            if !keyframe{skipping=started; continue}
                        }
                        if skipping && !keyframe{
                            // The request can be lost too.
                            if asked.elapsed()>Duration::from_millis(500) {
                                self.keyframe(frame.mid);
                                asked=Instant::now();
                            }
                            continue
                        }
                        let capture=clock.capture(&frame,&mut seen);
                        let mid=frame.mid;
                        match frames.try_send((frame.data,capture)) {
                            Ok(())=>skipping=false,
                            Err(TrySendError::Full(_))=>{
                                if !skipping {
                                    backlogs.retain(|at|at.elapsed()<STRUGGLE);
                                    backlogs.push(Instant::now());
                                    if backlogs.len()>=BACKLOGS {
                                        backlogs.clear();
                                        let short=link.feed.frame(None).map_or(limit,|f|f.width.min(f.height) as u32);
                                        limit=below(short.min(limit));
                                    }
                                }
                                skipping=true;
                                self.keyframe(mid);
                            }
                            Err(TrySendError::Disconnected(_))=>return Err(VIDEO),
                        }
                        started=true;
                        last=Instant::now();
                    }
                    _=>{}
                }
            };
            if link.feed.line.stopping(){return Ok(())}
            let timeout=deadline.saturating_duration_since(Instant::now()).clamp(Duration::from_millis(1),Duration::from_millis(100));
            self.socket.set_read_timeout(Some(timeout)).map_err(|_|NETWORK)?;
            let input=match self.socket.recv_from(&mut buf){
                Ok((len,source))=>{
                    let Some(destination)=self.local(source) else{continue};
                    let Ok(contents)=buf[..len].try_into() else{continue};
                    Input::Receive(Instant::now(),Receive{proto:Protocol::Udp,source,destination,contents})
                }
                Err(e) if matches!(e.kind(),std::io::ErrorKind::WouldBlock|std::io::ErrorKind::TimedOut|std::io::ErrorKind::ConnectionReset)=>Input::Timeout(Instant::now()),
                Err(_)=>return Err(NETWORK),
            };
            self.rtc.handle_input(input).map_err(|_|LOST)?;
        }
        Err(LOST)
    }
}

/// The next size down, never under what every phone can send.
fn below(short:u32)->u32{
    STEPS.into_iter().rev().find(|step|*step<short).unwrap_or(LEAST).max(LEAST)
}

/// Where a packet sits on the phone's own media clock.
fn place(packet:&str0m::media::MediaData)->i64{(packet.time.as_seconds()*SECOND as f64) as i64}

/// The part of an Annex B picture that says what size it is, when it has one.
fn shape(data:&[u8])->Option<&[u8]>{
    let start=data.windows(4).position(|b|b[..3]==[0,0,1] && b[3]&31==7)?+3;
    let rest=&data[start..];
    let end=rest.windows(3).position(|b|b[..2]==[0,0] && b[2]<=1).unwrap_or(rest.len());
    Some(&rest[..end])
}

impl Link {
    /// How late a picture captured then is ready: up at once, and down slowly.
    pub fn measure(&self,capture:i64){
        let latency=(now()-capture).clamp(0,SLOWEST);
        let old=self.latency.load(Relaxed);
        self.latency.store(latency.max(old-old/100),Relaxed);
    }
}

/// The phone's decoder thread. It owns every decoder object, so none crosses a thread.
fn decode(link:&Link,queue:Receiver<(Arc<[u8]>,i64)>,opened:SyncSender<Result<()>>){
    let started=super::platform::decode::Session::start().map_err(|_|VIDEO)
        .and_then(|session|Ok((session,Decoder::open(&link.feed).map_err(|_|VIDEO)?)));
    let (_session,mut decoder)=match started {
        Ok(it)=>{ let _=opened.send(Ok(())); it }
        Err(error)=>{ let _=opened.send(Err(error)); return }
    };
    let mut known:Option<Vec<u8>>=None;
    for (data,capture) in queue {
        // Turning the phone changes the size of its picture. FFmpeg would squeeze the new one
        // into the shape it began with, so a new shape gets a new decoder.
        if let Some(next)=shape(&data).filter(|next|known.as_deref()!=Some(*next)) {
            if known.is_some() {
                drop(decoder);
                let Ok(next)=Decoder::open(&link.feed) else {return};
                decoder=next;
            }
            known=Some(next.to_vec());
        }
        // Returning drops the queue, and the network loop sees the decoder has gone.
        if timed(Stage::Decode,||decoder.give(&data,capture,&link.feed)).is_err(){return}
        // Measured once decoded, because the frame is only ready to compose from then.
        link.measure(capture);
    }
}

/// Map the phone wall clock to our performance counter using the shortest ping.
/// Anchor RTP timestamps between sparse capture-time extensions.
#[derive(Default)]
struct SyncClock {
    ping:i64,
    /// The quickest ping, the difference between the clocks it gave, and when.
    offset:Option<(i64,i64,i64)>,
}
/// Picture and sound count from different places, so each has its own anchor to one clock.
#[derive(Default)]
struct Anchor { at:Option<(i64,i64)>, previous:i64 }
impl SyncClock {
    fn pong(&mut self,msg:&Value) {
        if msg["id"].as_i64()!=Some(self.ping){return}
        let Some(ms)=msg["time"].as_f64().filter(|v|(0.0..1e13).contains(v)) else{return};
        let elapsed=now()-self.ping;
        // Two clocks drift apart by some tens of milliseconds an hour, so an old answer slowly
        // gives way to a newer one that is nearly as quick.
        if self.offset.is_none_or(|(best,_,at)|elapsed<best+(now()-at)/5000){
            self.offset=Some((elapsed,self.ping+elapsed/2-(ms*10000.) as i64,now()));
        }
    }
    fn capture(&self,frame:&str0m::media::MediaData,anchor:&mut Anchor)->i64{
        let arrival=now();
        let rtp=place(frame);
        let absolute=frame.ext_vals.abs_capture_time.as_ref().and_then(|t|{
            let (_,offset,_)=self.offset?;
            let epoch=t.capture_time.duration_since(UNIX_EPOCH).ok()?;
            let ts=i64::try_from(epoch.as_nanos()/100).ok()?;
            ts.checked_add(offset)?.checked_sub((t.clock_offset_secs().unwrap_or_default()*SECOND as f64) as i64)
        });
        let valid=|t:&i64|(arrival-SLOWEST..=arrival).contains(t);
        if let Some(time)=absolute.filter(valid){anchor.at=Some((rtp,time));}
        let estimated=anchor.at.map(|(base,t)|t+rtp-base).filter(valid).unwrap_or_else(||{
            let transit=self.offset.map_or(0,|(rtt,..)|rtt/2);
            let time=arrival-SECOND/20-transit.min(SECOND/5);
            anchor.at=Some((rtp,time));
            time
        });
        anchor.previous=estimated.max(anchor.previous+1).min(arrival);
        anchor.previous
    }
}


pub(super) use super::platform::decode::firewall_ready;
