//! Private channels from the recorder to the encoder.
//!
//! A named pipe with a security descriptor that admits only the owner. The frames of a take
//! go down these, so nothing else running as another user may open one, and nothing off this
//! machine may open one at all.
use std::{io, path::Path};
use tokio::{
    io::AsyncWriteExt,
    net::windows::named_pipe::{NamedPipeServer, ServerOptions},
};

/// The name FFmpeg is given on its command line, and the one `create` opens.
pub(in crate::recording) fn name(_dir: Option<&Path>, id: u64, kind: &str) -> String {
    format!(r"\\.\pipe\minividcut-{kind}-{id:016x}")
}

/// One channel, waiting for the encoder to pick up the other end.
pub(in crate::recording) struct Channel(NamedPipeServer);

impl Channel {
    /// Waits for the encoder to open its end.
    pub async fn connect(&mut self) -> io::Result<()> {
        self.0.connect().await
    }
    pub async fn write_all(&mut self, bytes: &[u8]) -> io::Result<()> {
        self.0.write_all(bytes).await
    }
}

/// Lets only the current user open the pipe.
pub(in crate::recording) fn create(name: &str, buffer: usize) -> io::Result<Channel> {
    use windows::{
        core::w,
        Win32::{
            Foundation::{LocalFree, HLOCAL},
            Security::{
                Authorization::{ConvertStringSecurityDescriptorToSecurityDescriptorW, SDDL_REVISION_1},
                PSECURITY_DESCRIPTOR, SECURITY_ATTRIBUTES,
            },
        },
    };
    let mut descriptor = PSECURITY_DESCRIPTOR::default();
    // SAFETY: the descriptor is valid for the whole call that uses it and freed once after.
    unsafe {
        // Full access for the owner of the pipe, inherited by nobody else.
        let rule = w!("D:P(A;;GA;;;OW)");
        ConvertStringSecurityDescriptorToSecurityDescriptorW(rule, SDDL_REVISION_1, &mut descriptor, None)?;
        let mut attributes = SECURITY_ATTRIBUTES {
            nLength: size_of::<SECURITY_ATTRIBUTES>() as u32,
            lpSecurityDescriptor: descriptor.0,
            bInheritHandle: false.into(),
        };
        let server = ServerOptions::new()
            .first_pipe_instance(true)
            .max_instances(1)
            .access_inbound(false)
            .reject_remote_clients(true)
            .out_buffer_size(buffer as u32)
            .create_with_security_attributes_raw(name, (&raw mut attributes).cast());
        LocalFree(Some(HLOCAL(descriptor.0)));
        server.map(Channel)
    }
}

/// How the encoder is started: no console window of its own, and a little above normal so a
/// busy desktop cannot starve the one process that must not fall behind.
pub(in crate::recording) fn encoder_flags() -> u32 {
    use windows::Win32::System::Threading::{ABOVE_NORMAL_PRIORITY_CLASS, CREATE_NO_WINDOW};
    ABOVE_NORMAL_PRIORITY_CLASS.0 | CREATE_NO_WINDOW.0
}

pub(in crate::recording) fn configure(command: &mut tokio::process::Command) {
    command.creation_flags(encoder_flags());
}

/// FFmpeg 9 (bundled on macOS) only accepts thread_queue_size on outputs.
pub(in crate::recording) fn input_queue(command: &mut tokio::process::Command, packets: &str) {
    if !cfg!(target_os = "macos") {
        command.args(["-thread_queue_size", packets]);
    }
}
