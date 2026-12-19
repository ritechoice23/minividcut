//! H.264 from a phone, decoded by the FFmpeg that ships with the app, the same way as on macOS
//! and Linux. One path means one set of failures. Measured on this machine it cost no more
//! than the Media Foundation transform it replaced: 5, 15, 32 and 64% of a core against 8, 18,
//! 41 and 73% for 540p30, 1080p30, 1080p60 and 2160p30.
use windows::{core::Result as WinResult, Win32::System::Com::{CoCreateInstance, CLSCTX_INPROC_SERVER}};

pub(in crate::recording) use super::super::ffmpeg::Decoder;

pub(in crate::recording) fn firewall_ready() -> Option<bool> {
    use windows::Win32::NetworkManagement::WindowsFirewall::*;
    super::ready();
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
    Some(check().unwrap_or(false))
}

pub(in crate::recording) struct Session;
impl Session {
    pub fn start() -> std::io::Result<Self> {
        super::ready();
        Ok(Self)
    }
}
