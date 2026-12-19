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
    let profile=Profile{width:640,height:480,fps:30,bitrate:1_000_000};
    let link=Link{feed:VideoFeed::new(true),secret:Secret::new().unwrap(),profile:Mutex::new(profile),strained:AtomicBool::new(false),recording:AtomicBool::new(true),contributed:AtomicBool::new(false),latency:AtomicI64::new(0),created:Instant::now()};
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
