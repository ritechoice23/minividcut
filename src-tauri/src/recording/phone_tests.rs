use super::*;

/// The fixture is 160 × 90, which H.264 codes as 160 × 96, so this also holds the decoder
/// to the picture the phone sent rather than the padded rows underneath it.
#[test]
fn decodes_annex_b_into_recycled_nv12_frames() {
    super::super::feed::apartment();
    let feed=VideoFeed::new(true);
    let fixture=include_bytes!("phone.h264");
    // SAFETY: the transform is created, fed and released on this thread.
    unsafe {
        MFStartup(MF_VERSION,MFSTARTUP_LITE).unwrap();
        let mut decoder=Decoder::new().unwrap();
        let mut buffers=std::collections::HashSet::new();
        for index in 1..=120 {
            let time=index*SECOND/30;
            decoder.push(fixture,time,&feed).unwrap();
            if let Some(frame)=feed.frame(None) {
                assert_eq!((frame.width,frame.height,frame.data.len()),(160,90,160*90*3/2));
                assert!(frame.time<=time);
                if index>20 { buffers.insert(frame.data.as_ptr()); }
            }
        }
        decoder.transform.ProcessMessage(MFT_MESSAGE_COMMAND_DRAIN,0).unwrap();
        decoder.read(&feed).unwrap();
        assert_eq!(feed.frame(None).unwrap().time,120*SECOND/30);
        assert!((1..=9).contains(&buffers.len()),"{} buffers",buffers.len());
        drop(decoder);
        MFShutdown().unwrap();
    }
}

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
    let profile=Profile{width:640,height:480,fps:30,bitrate:1_000_000};
    let link=Link{feed:VideoFeed::new(true),secret:Secret::new().unwrap(),profile:Mutex::new(profile),strained:AtomicBool::new(false),recording:AtomicBool::new(true),latency:AtomicI64::new(0),created:Instant::now()};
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
    assert_eq!((frame.width,frame.height),(640,480));
    assert!(link.latency.load(Relaxed)>0);
}


#[test]
#[ignore = "isolated Windows decode benchmark, requires FFmpeg with libx264 on PATH"]
fn measure_phone_decode() {
    fn cpu() -> f64 {
        use windows::Win32::{Foundation::FILETIME, System::Threading::{GetCurrentProcess,GetProcessTimes}};
        let mut times = [FILETIME::default();4];
        let [start,end,kernel,user] = &mut times;
        // SAFETY: each output is an independent FILETIME in this stack frame.
        unsafe { GetProcessTimes(GetCurrentProcess(),start,end,kernel,user).unwrap(); }
        let units = |t:&FILETIME| (u64::from(t.dwHighDateTime)<<32) | u64::from(t.dwLowDateTime);
        (units(kernel)+units(user)) as f64 / SECOND as f64
    }
    super::super::feed::apartment();
    // 960 × 540 is what one phone in a four-way grid is asked for, which is the case that
    // decides whether a tired computer can hold four of them at once.
    for (w,h,fps) in [(960,540,30),(1920,1080,30),(1920,1080,60),(3840,2160,30)] {
        // At the bitrate we actually ask a phone for, since that is the stream we decode.
        let rate=(6_000_000u64*(h as u64).pow(2)*fps as u64/(1080*1080*30)).min(24_000_000);
        let encoded=std::process::Command::new("ffmpeg").args([
            "-v","error","-f","lavfi","-i",&format!("testsrc2=size={w}x{h}:rate={fps}"),
            "-frames:v","100","-c:v","libx264","-threads","3","-preset","ultrafast",
            "-b:v",&rate.to_string(),"-maxrate",&rate.to_string(),"-bufsize",&(rate/2).to_string(),
            "-tune","zerolatency","-x264-params","aud=1","-f","h264","pipe:1"
        ]).output().unwrap();
        assert!(encoded.status.success());
        let mut offsets:Vec<_>=encoded.stdout.windows(5).enumerate().filter_map(|(i,b)|(b==[0,0,0,1,9]).then_some(i)).collect();
        assert_eq!(offsets.len(),100);
        offsets.push(encoded.stdout.len());
        let feed=VideoFeed::new(true);
        feed.hold(SECOND*4/10);
        // SAFETY: as in the fixture test, keep Media Foundation alive through decoder release.
        unsafe{
            MFStartup(MF_VERSION,MFSTARTUP_LITE).unwrap();
            let mut decoder=Decoder::new().unwrap();
            let start=Instant::now();
            let initial=cpu();
            for (index,range) in offsets.windows(2).enumerate(){
                decoder.push(&encoded.stdout[range[0]..range[1]],index as i64*SECOND/fps,&feed).unwrap();
            }
            decoder.transform.ProcessMessage(MFT_MESSAGE_COMMAND_DRAIN,0).unwrap();
            decoder.read(&feed).unwrap();
            let core=(cpu()-initial)*fps as f64;
            let frame=feed.frame(None).unwrap();
            eprintln!("{w}x{h}@{fps}: actual {}x{}, {:.2} ms/frame, {:.2}% of one core",frame.width,frame.height,start.elapsed().as_secs_f64()*10.0,core);
            assert_eq!((frame.width,frame.height,frame.time),(w,h,99*SECOND/fps));
            drop(decoder);
            MFShutdown().unwrap();
        }
    }
}

