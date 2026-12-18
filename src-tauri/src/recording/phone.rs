use super::{camera::Format, clock::{now, SECOND}, compositor::Frame, feed::{lock, VideoFeed}, usage::{timed, Stage}};
use std::{mem::ManuallyDrop, sync::Arc};
use windows::{core::{Error, Result as WinResult}, Win32::{Media::MediaFoundation::*, System::Com::{CoCreateInstance, CLSCTX_INPROC_SERVER}}};

/// One synchronous transform per receiver. All COM calls stay on the owning MTA thread.
struct Decoder {
    transform: IMFTransform,
    output: Option<IMFSample>,
    format: Option<Format>,
}

unsafe fn sample(size: u32) -> WinResult<IMFSample> {
    let sample = MFCreateSample()?;
    sample.AddBuffer(&MFCreateMemoryBuffer(size)?)?;
    Ok(sample)
}

impl Decoder {
    unsafe fn new() -> WinResult<Self> {
        let transform: IMFTransform = CoCreateInstance(&CLSID_MSH264DecoderMFT, None, CLSCTX_INPROC_SERVER)?;
        transform.GetAttributes()?.SetUINT32(&MF_LOW_LATENCY, 1)?;
        let input = MFCreateMediaType()?;
        input.SetGUID(&MF_MT_MAJOR_TYPE, &MFMediaType_Video)?;
        input.SetGUID(&MF_MT_SUBTYPE, &MFVideoFormat_H264)?;
        input.SetUINT32(&MF_MT_INTERLACE_MODE, MFVideoInterlace_Progressive.0 as u32)?;
        transform.SetInputType(0, &input, 0)?;
        let mut decoder = Self { transform, output: None, format: None };
        decoder.configure()?;
        decoder.transform.ProcessMessage(MFT_MESSAGE_NOTIFY_BEGIN_STREAMING, 0)?;
        decoder.transform.ProcessMessage(MFT_MESSAGE_NOTIFY_START_OF_STREAM, 0)?;
        Ok(decoder)
    }

    unsafe fn configure(&mut self) -> WinResult<()> {
        for index in 0..32 {
            let kind = self.transform.GetOutputAvailableType(0, index)?;
            if kind.GetGUID(&MF_MT_SUBTYPE)? != MFVideoFormat_NV12 { continue; }
            self.transform.SetOutputType(0, &kind, 0)?;
            let info = self.transform.GetOutputStreamInfo(0)?;
            if info.cbSize > 64 * 1024 * 1024 { return Err(Error::from_hresult(MF_E_INVALIDMEDIATYPE)); }
            self.output = if info.dwFlags & MFT_OUTPUT_STREAM_PROVIDES_SAMPLES.0 as u32 == 0 {
                Some(sample(info.cbSize.max(1))?)
            } else { None };
            self.format = Format::from_type(&kind).ok();
            return Ok(());
        }
        Err(Error::from_hresult(MF_E_INVALIDMEDIATYPE))
    }

    unsafe fn push(&mut self, bytes: &[u8], time: i64, feed: &VideoFeed) -> WinResult<()> {
        // ProcessInput can retain a compressed sample, so only recycle the synchronous output.
        let input = sample(bytes.len().try_into().map_err(|_| Error::from_hresult(MF_E_INVALIDMEDIATYPE))?)?;
        let buffer = input.GetBufferByIndex(0)?;
        let mut dst = std::ptr::null_mut();
        buffer.Lock(&mut dst, None, None)?;
        std::ptr::copy_nonoverlapping(bytes.as_ptr(), dst, bytes.len());
        buffer.Unlock()?;
        buffer.SetCurrentLength(bytes.len() as u32)?;
        input.SetSampleTime(time)?;
        self.transform.ProcessInput(0, &input, 0)?;
        self.read(feed)
    }

    unsafe fn read(&mut self, feed: &VideoFeed) -> WinResult<()> {
        loop {
            if let Some(sample) = &self.output { sample.GetBufferByIndex(0)?.SetCurrentLength(0)?; }
            let mut slot = [MFT_OUTPUT_DATA_BUFFER { pSample: ManuallyDrop::new(self.output.clone()), ..Default::default() }];
            let result = self.transform.ProcessOutput(0, &mut slot, &mut 0);
            // Windows bindings leave both COM references to the caller on every exit path.
            let picture = ManuallyDrop::take(&mut slot[0].pSample);
            ManuallyDrop::drop(&mut slot[0].pEvents);
            match result {
                Err(e) if e.code() == MF_E_TRANSFORM_NEED_MORE_INPUT => return Ok(()),
                Err(e) if e.code() == MF_E_TRANSFORM_STREAM_CHANGE => { self.configure()?; continue; }
                other => other?,
            }
            let picture = picture.ok_or_else(|| Error::from_hresult(MF_E_INVALIDMEDIATYPE))?;
            let format = self.format.ok_or_else(|| Error::from_hresult(MF_E_INVALIDMEDIATYPE))?;
            let (width,height) = format.dimensions();
            if width == 0 || height == 0 || width.max(height) > 4096 { return Err(Error::from_hresult(MF_E_INVALIDMEDIATYPE)); }
            let time = picture.GetSampleTime()?;
            let mut data = feed.buffer();
            if format.copy(&picture.ConvertToContiguousBuffer()?, &mut data)? {
                if feed.frame(None).is_none_or(|old| (old.width,old.height)!=(width,height)) {
                    *lock(&feed.mode) = format!("{width} × {height}");
                }
                feed.push(Frame { width, height, data, time, bt709: height >= 720, full_range:false });
            }
        }
    }
}

#[cfg(test)]
#[path="phone_tests.rs"]
mod tests;

use super::{engine::Output as Settings, feed::{Failure, Reason}};
use aes_gcm::{Aes256Gcm, KeyInit, Nonce, aead::{Aead, Payload}};
use base64::{Engine as _, engine::general_purpose::URL_SAFE_NO_PAD};
use reqwest::blocking::Client;
use serde::Serialize;
use serde_json::{json, Value};
use std::{net::{Ipv4Addr, SocketAddr, UdpSocket}, sync::{Mutex, atomic::{AtomicBool, AtomicI64, Ordering::Relaxed}}, time::{Instant, Duration, UNIX_EPOCH}};
use str0m::{Rtc, Candidate, Input, Output, Event, change::{SdpAnswer, SdpPendingOffer}, media::{Direction,MediaKind}, net::{Protocol,Receive}, rtp::Extension, channel::ChannelId};

const HOST: &str = "https://minividcut-pair.zionstack.com";
const OFFLINE: &str = "Pairing needs internet access. Check your connection and try again.";
const EXPIRED: &str = "Pairing expired. Get a new code.";
const NETWORK: &str = "Connect both devices to the same private Wi-Fi. Guest networks may block video. Try your phone’s hotspot and allow MiniVidCut through Windows Firewall.";
const VIDEO: &str = "Could not receive H.264. Try Safari or Chrome and check that Windows Media Foundation is installed.";
const LOST: &str = "Phone disconnected. Keep its camera page open and reconnect.";
type Result<T> = std::result::Result<T, &'static str>;

/// The only sizes a phone is ever asked for. A tile nudged a few pixels wider must not make
/// the sender change size, which costs a keyframe, so the ask climbs in steps.
const STEPS: [u32; 6] = [360, 540, 720, 1080, 1440, 2160];

#[derive(Clone, Copy, PartialEq, Serialize)]
struct Profile { width:u32, height:u32, fps:u32, bitrate:u32 }

impl Profile {
    /// `share` is how much of the frame's own height this phone has to fill. A quarter of the
    /// frame is asked for a quarter of the picture: the rest would be encoded on a phone that
    /// gets hot, carried over the Wi-Fi and decoded here, all to be thrown away on the way
    /// into a small tile. With four phones in a grid that is the difference between holding
    /// the take and dropping frames.
    fn new(output: &Settings, share: f64) -> Self {
        let full = output.resolution.min(2160);
        let wanted = (f64::from(full) * share.clamp(0.0, 1.0)).ceil() as u32;
        let short = STEPS.into_iter().find(|step| *step >= wanted).unwrap_or(2160).min(full);
        let long = short*16/9;
        let (width,height) = if output.portrait {(short,long)} else {(long,short)};
        let fps=output.fps;
        let bitrate = (6_000_000u64 * u64::from(short).pow(2) * u64::from(fps) / (1080*1080*30)).min(24_000_000) as u32;
        Self {width,height,fps,bitrate}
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

/// Held by the source, independent of whether the Record tab is visible.
pub(super) struct Link {
    pub feed:Arc<VideoFeed>,
    secret:Secret,
    profile:Mutex<Profile>,
    pub recording:AtomicBool,
    /// The phone has told us it is working hard. Said on this screen too, so the person
    /// at the computer can lower the size before the picture softens.
    pub strained:AtomicBool,
    pub latency:AtomicI64,
    created:Instant,
}

impl Link {
    #[cfg(test)]
    pub(super) fn fake(feed: Arc<VideoFeed>, output: &Settings) -> Arc<Self> {
        Arc::new(Self {feed, secret:Secret::new().unwrap(), profile:Mutex::new(Profile::new(output,1.0)), recording:AtomicBool::new(false), strained:AtomicBool::new(false), latency:AtomicI64::new(SECOND/4), created:Instant::now()})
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
    pub fn configure(&self,settings:&Settings,share:f64,recording:bool){
        // A phone that has not sent a frame into this take has nothing to soften yet, so one
        // paired in the middle of a shoot still settles straight to the size of its tile.
        let settled=recording && self.feed.line.status(true)==super::feed::Status::Live;
        let next=Profile::new(settings,share);
        let mut profile=lock(&self.profile);
        if !settled || next.height>profile.height || next.fps>profile.fps { *profile=next; }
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
        let link=Arc::new(Self{feed:VideoFeed::new(true),secret:Secret::new()?,profile:Mutex::new(Profile::new(settings,1.0)),recording:AtomicBool::new(false),strained:AtomicBool::new(false),latency:AtomicI64::new(0),created:Instant::now()});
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
                shared.feed.line.fail(Failure{reason:if shared.latency.load(Relaxed)>0{Reason::Lost}else{Reason::Failed}, message:message.into()});
            }
            shared.feed.line.close(Ok(()),"phone");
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
}

impl Peer {
    fn new()->Result<Self>{
        let socket=UdpSocket::bind((Ipv4Addr::UNSPECIFIED,0)).map_err(|_|NETWORK)?;
        let port=socket.local_addr().map_err(|_|NETWORK)?.port();
        let mut config=Rtc::builder().clear_codecs().set_extension(7,Extension::AbsoluteCaptureTime);
        config.codec_config().add_h264(108.into(),Some(109.into()),true,0x42e033);
        config.codec_config().add_h264(114.into(),Some(115.into()),true,0x640033);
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
        Ok(Self{socket,addresses,rtc,pending:None,control:None})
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
        super::feed::apartment();
        // SAFETY: all decoder references are dropped before MFShutdown on this thread.
        unsafe{
            MFStartup(MF_VERSION,MFSTARTUP_LITE).map_err(|_|VIDEO)?;
            let result=Decoder::new().map_err(|_|VIDEO).and_then(|mut decoder|self.run(link,&mut decoder));
            let _=MFShutdown();
            result
        }
    }


    fn send(&mut self, msg:Value) {
        if let Some(mut channel)=self.control.and_then(|id|self.rtc.channel(id)) {
            let _=channel.write(false,msg.to_string().as_bytes());
        }
    }

    fn run(&mut self,link:&Link,decoder:&mut Decoder)->Result<()>{
        let mut clock=SyncClock::default();
        let mut buf=[0u8;65536];
        let mut ping=Instant::now();
        let mut last=Instant::now();
        let mut sent=None;
        let mut recording=None;
        let mut started=false;
        while self.rtc.is_alive() {
            if link.feed.line.stopping(){ self.send(json!({"type":"stop"})); }
            if self.control.is_some() && !link.feed.line.stopping() {
                let profile=*lock(&link.profile);
                if sent!=Some(profile) {
                    let mut message=json!(profile);
                    message["type"]=json!("profile");
                    self.send(message);
                    sent=Some(profile);
                }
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
                    Output::Event(Event::ChannelData(data)) if Some(data.id)==self.control && data.data.len()<1024=>{
                        if let Ok(msg)=serde_json::from_slice::<Value>(&data.data) {
                            match msg["type"].as_str(){
                                Some("stop")=>return Err(LOST),
                                Some("pong")=>clock.pong(&msg),
                                Some("strain")=>link.strained.store(msg["high"].as_bool().unwrap_or(false),Relaxed),
                                _=>{}
                            }
                        }
                    }
                    Output::Event(Event::MediaData(frame))=>{
                        if !frame.contiguous || (!started && !frame.is_keyframe()) {
                            if let Some(mut writer)=self.rtc.writer(frame.mid){
                                let _=writer.request_keyframe(None,str0m::media::KeyframeRequestKind::Pli);
                            }
                            if !frame.is_keyframe(){continue}
                        }
                        let capture=clock.capture(&frame);
                        // SAFETY: the transform never crosses threads, and str0m has reassembled Annex B.
                        timed(Stage::Decode,||unsafe{decoder.push(&frame.data,capture,&link.feed)}).map_err(|_|VIDEO)?;
                        let latency=(now()-capture).clamp(0,SECOND/2);
                        let old=link.latency.load(Relaxed);
                        link.latency.store(latency.max(old-old/100),Relaxed);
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

/// Map the phone wall clock to our performance counter using the shortest ping.
/// Anchor RTP timestamps between sparse capture-time extensions.
#[derive(Default)]
struct SyncClock {
    ping:i64,
    offset:Option<(i64,i64)>,
    anchor:Option<(i64,i64)>,
    previous:i64,
}
impl SyncClock {
    fn pong(&mut self,msg:&Value) {
        if msg["id"].as_i64()!=Some(self.ping){return}
        let Some(ms)=msg["time"].as_f64().filter(|v|(0.0..1e13).contains(v)) else{return};
        let elapsed=now()-self.ping;
        if self.offset.is_none_or(|(best,_)|elapsed<best){
            self.offset=Some((elapsed,self.ping+elapsed/2-(ms*10000.) as i64));
        }
    }
    fn capture(&mut self,frame:&str0m::media::MediaData)->i64{
        let arrival=now();
        let rtp=(frame.time.as_seconds()*SECOND as f64) as i64;
        let absolute=frame.ext_vals.abs_capture_time.as_ref().and_then(|t|{
            let (_,offset)=self.offset?;
            let epoch=t.capture_time.duration_since(UNIX_EPOCH).ok()?;
            let ts=i64::try_from(epoch.as_nanos()/100).ok()?;
            ts.checked_add(offset)?.checked_sub((t.clock_offset_secs().unwrap_or_default()*SECOND as f64) as i64)
        });
        let valid=|t:&i64|(arrival-SECOND/2..=arrival).contains(t);
        if let Some(time)=absolute.filter(valid){self.anchor=Some((rtp,time));}
        let estimated=self.anchor.map(|(base,t)|t+rtp-base).filter(valid).unwrap_or_else(||{
            let transit=self.offset.map_or(0,|(rtt,_)|rtt/2);
            let time=arrival-SECOND/20-transit.min(SECOND/5);
            self.anchor=Some((rtp,time));
            time
        });
        self.previous=estimated.max(self.previous+1).min(arrival);
        self.previous
    }
}


pub(super) fn firewall_ready() -> bool {
    use windows::Win32::NetworkManagement::WindowsFirewall::*;
    super::feed::apartment();
    fn check() -> WinResult<bool> {
        // SAFETY: read-only policy access from a blocking MTA thread.
        unsafe {
            let policy: INetFwPolicy2 = CoCreateInstance(&NetFwPolicy2, None, CLSCTX_INPROC_SERVER)?;
            let rule = policy.Rules()?.Item(&"MiniVidCut Phone Camera".into())?;
            let path = rule.ApplicationName()?.to_string();
            Ok(rule.Enabled()?.as_bool()
                && rule.Profiles()? == NET_FW_PROFILE2_PRIVATE.0
                && rule.Action()? == NET_FW_ACTION_ALLOW
                && rule.Direction()? == NET_FW_RULE_DIR_IN
                && rule.Protocol()? == NET_FW_IP_PROTOCOL_UDP.0
                && std::env::current_exe().is_ok_and(|exe| exe.to_string_lossy().eq_ignore_ascii_case(&path)))
        }
    }
    check().unwrap_or(false)
}

