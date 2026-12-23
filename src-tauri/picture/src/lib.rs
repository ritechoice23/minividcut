//! The pixel work behind a recording. It is its own crate so development builds
//! can compile it optimized: unoptimized, one 1080p frame takes over 100 ms.
pub mod compositor;
pub mod painters;
pub mod scene;
pub mod shrink;
pub mod turn;
pub mod blend;
pub mod matte;
pub mod pixels;
