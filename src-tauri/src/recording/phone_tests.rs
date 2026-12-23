use super::*;
#[test]
fn authenticated_slots_cannot_be_swapped_or_read_with_another_key() {
    let mut key=Secret::new().unwrap();
    let packet=key.seal('a',b"offer").unwrap();
    assert_eq!(key.read('a',&packet).unwrap(),b"offer");
    assert!(key.read('b',&packet).is_err());
    key.key[0]^=1;
    assert!(key.read('a',&packet).is_err());
    assert!(key.read('a',&[1;10]).is_err());
}

#[test]
#[ignore = "requires a private interface, Chrome, Playwright and a built website"]
fn browser_to_windows() {
    use std::{io::{BufRead,Write},process::{Command,Stdio}};
    let profile=Profile{width:640,height:480,fps:30,bitrate:1_000_000,most:480,limit:2160,hold:""};
    let link=Link::new(VideoFeed::new(true),Secret::new().unwrap(),profile);
    link.recording.store(true,Relaxed);
    let sound=link.sound.tap();
    let mut peer=Peer::new().unwrap();
    let offer=peer.offer(profile).unwrap();
    let packet=link.secret.seal('a',offer.as_bytes()).unwrap();
    let mut browser=Command::new("node").arg("../scripts/check-phone.cjs").stdin(Stdio::piped()).stdout(Stdio::piped()).spawn().unwrap();
    writeln!(browser.stdin.take().unwrap(),"{}",json!({"link":link.url(),"offer":URL_SAFE_NO_PAD.encode(packet)})).unwrap();
    let mut answer=String::new();
    std::io::BufReader::new(browser.stdout.take().unwrap()).read_line(&mut answer).unwrap();
    let packet=URL_SAFE_NO_PAD.decode(answer.trim()).unwrap();
    let data:Value=serde_json::from_slice(&link.secret.read('b',&packet).unwrap()).unwrap();
    let result=peer.receive(&link,data["sdp"].as_str().unwrap());
    let latest=link.feed.frame(None);
    eprintln!("End state {result:?}, status {:?}, latency {}",link.feed.line.status(true),link.latency.load(Relaxed));
    assert!(browser.wait().unwrap().success(),"{result:?}");
    assert_eq!(result,Err(LOST));
    let frame=latest.expect("no decoded picture");
    assert_eq!(frame.height,480);
    assert!(frame.width>=640);
    assert!(link.latency.load(Relaxed)>0);
    // The fake microphone beeps once a second.
    let mut ring=lock(&sound);
    let end=ring.end().expect("no sound arrived");
    let mut heard=vec![[0f32;2];72_000];
    ring.read(end-SECOND*3/2,&mut heard);
    let peak=heard.iter().fold(0f32,|peak,sample|peak.max(sample[0].abs()));
    eprintln!("Sound peak {peak}, {} gaps",ring.gaps);
    assert!(peak>0.01);
    assert!(!link.unmuted.load(Relaxed));
}

#[test]
fn a_smaller_picture_is_still_a_picture_and_a_struggling_computer_asks_for_less() {
    assert_eq!(below(2160),1440);
    assert_eq!(below(1440),1080);
    assert_eq!(below(1080),720);
    // It never goes on asking for less than that.
    assert_eq!(below(720),720);
    assert_eq!(below(480),720);
}

/// Turning a phone changes the size of what it sends, in the middle of the same connection.
#[test]
fn a_turned_phone_keeps_its_shape() {
    let clip=|size:&str|{
        let made=crate::video::command("ffmpeg").args(["-v","error","-f","lavfi","-i",&format!("testsrc2=size={size}:rate=30"),"-frames:v","1"])
            .args(["-c:v","libx264","-preset","ultrafast","-tune","zerolatency","-pix_fmt","yuv420p","-f","h264","pipe:1"]).output().unwrap();
        assert!(made.status.success());
        made.stdout
    };
    let (wide,tall)=(clip("320x180"),clip("180x320"));
    assert!(shape(&wide).is_some() && shape(&wide)!=shape(&tall));
    assert!(shape(&[0,0,0,1,0x41,1,2,3]).is_none());
    let link=Link::new(VideoFeed::new(true),Secret::new().unwrap(),Profile::new(&settings(),Need::WHOLE));
    let (frames,queue)=sync_channel::<(Arc<[u8]>,i64)>(QUEUE);
    let (opened,open)=sync_channel(1);
    std::thread::scope(|scope|{
        let link=&link;
        scope.spawn(move||decode(link,queue,opened));
        open.recv().unwrap().unwrap();
        for (clip,size) in [(&wide,(320,180)),(&tall,(180,320)),(&wide,(320,180))] {
            let started=Instant::now();
            while link.feed.frame(None).is_none_or(|frame|(frame.width,frame.height)!=size) {
                assert!(started.elapsed()<Duration::from_secs(10),"no {size:?} picture");
                let _=frames.try_send((clip.as_slice().into(),now()));
                std::thread::sleep(Duration::from_millis(33));
            }
        }
        drop(frames);
    });
}

fn settings()->Settings{
    Settings{resolution:1080,portrait:false,fps:30,quality:"high".into(),container:super::super::writer::Container::Mp4,folder:"".into(),name:"Recording".into(),separate_tracks:false}
}

#[test]
fn a_phone_is_told_how_to_be_held_for_its_place() {
    let hold=|shape|Profile::new(&settings(),Need{share:1.0,shape,phones:1}).hold;
    assert_eq!((hold(Some(16.0/9.0)),hold(Some(9.0/16.0)),hold(Some(1.0)),hold(None)),("landscape","portrait","",""));
}
