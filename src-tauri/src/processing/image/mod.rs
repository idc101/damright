pub mod traits;
pub mod rust_processor;
pub mod sips_processor;
#[cfg(test)]
mod tests;

use std::path::Path;
use std::fs;
use std::sync::Arc;
use image::DynamicImage;
use crate::models::Photo;
pub use traits::ImageProcessor;
pub use rust_processor::RustImageProcessor;
pub use sips_processor::SipsImageProcessor;

pub fn get_processor() -> Arc<dyn ImageProcessor> {
    // For now, default to RustImageProcessor as it's more complete (adjustments)
    // But we could easily switch to Sips for speed if needed.
    Arc::new(RustImageProcessor)
}

pub fn apply_orientation(img: DynamicImage, orientation: u8) -> DynamicImage {
    match orientation {
        2 => img.fliph(),
        3 => img.rotate180(),
        4 => img.flipv(),
        5 => img.rotate90().fliph(),
        6 => img.rotate90(),
        7 => img.rotate270().fliph(),
        8 => img.rotate270(),
        _ => img,
    }
}

pub fn get_thumbnail_path(photo_path: &Path, cache_dir: &Path) -> std::path::PathBuf {
    let ext = photo_path.extension().and_then(|s| s.to_str()).unwrap_or("").to_lowercase();
    let thumb_ext = if is_video(&ext) { "png" } else if is_markdown(&ext) { "svg" } else { "jpg" };
    let path_str = photo_path.to_string_lossy().to_string();
    let path_hash = blake3::hash(path_str.as_bytes()).to_string();
    let prefix = &path_hash[0..2];
    cache_dir.join("thumbnails").join(prefix).join(format!("{}.{}", path_hash, thumb_ext))
}

struct TempDirGuard(std::path::PathBuf);

impl Drop for TempDirGuard {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn find_ffmpeg_binary() -> std::path::PathBuf {
    let mut candidates: Vec<std::path::PathBuf> = Vec::new();
    if let Some(home) = dirs::home_dir() {
        candidates.push(home.join(".local/bin/ffmpeg"));
    }
    candidates.push(std::path::PathBuf::from("/opt/homebrew/bin/ffmpeg"));
    candidates.push(std::path::PathBuf::from("/usr/local/bin/ffmpeg"));
    candidates.push(std::path::PathBuf::from("/usr/bin/ffmpeg"));

    candidates
        .into_iter()
        .find(|p| p.exists())
        .unwrap_or_else(|| std::path::PathBuf::from("ffmpeg"))
}

pub fn generate_video_thumbnail(video_path: &Path, output_path: &Path, max_size: u32) -> anyhow::Result<()> {
    use std::process::Command;

    let output_parent = output_path
        .parent()
        .ok_or_else(|| anyhow::anyhow!("Invalid video thumbnail output parent"))?;
    fs::create_dir_all(output_parent)?;

    let mut errors: Vec<String> = Vec::new();

    #[cfg(target_os = "macos")]
    {
        let tmp_dir = output_parent.join(format!(".ql_{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&tmp_dir)?;
        let _guard = TempDirGuard(tmp_dir.clone());

        let mut cmd = Command::new("qlmanage");
        cmd.arg("-t")
            .arg("-s")
            .arg(max_size.to_string())
            .arg("-o")
            .arg(&tmp_dir)
            .arg(video_path);

        let status = crate::processing::run_command_with_timeout(
            &mut cmd,
            std::time::Duration::from_secs(10),
        );

        match &status {
            Ok(output) if output.status.success() => {
                let expected_name = video_path
                    .file_name()
                    .map(|n| format!("{}.png", n.to_string_lossy()));
                let mut generated_path = expected_name
                    .map(|n| tmp_dir.join(n))
                    .filter(|p| p.metadata().map(|m| m.len() > 0).unwrap_or(false));

                if generated_path.is_none() {
                    if let Ok(entries) = fs::read_dir(&tmp_dir) {
                        for entry in entries.flatten() {
                            let p = entry.path();
                            if p.is_file() && p.metadata().map(|m| m.len() > 0).unwrap_or(false) {
                                generated_path = Some(p);
                                break;
                            }
                        }
                    }
                }

                if let Some(src) = generated_path {
                    fs::rename(src, output_path)?;
                    return Ok(());
                } else {
                    errors.push(format!(
                        "qlmanage exited 0 without producing thumbnail for {}. stdout: '{}', stderr: '{}'",
                        video_path.display(),
                        String::from_utf8_lossy(&output.stdout),
                        String::from_utf8_lossy(&output.stderr)
                    ));
                }
            }
            Ok(output) => {
                errors.push(format!(
                    "qlmanage failed with exit status {} for {}. stdout: '{}', stderr: '{}'",
                    output.status,
                    video_path.display(),
                    String::from_utf8_lossy(&output.stdout),
                    String::from_utf8_lossy(&output.stderr)
                ));
            }
            Err(e) => {
                errors.push(format!(
                    "qlmanage timed out/failed for {}: {}",
                    video_path.display(),
                    e
                ));
            }
        }
    }

    // Primary on non-macOS, and automatic fallback on macOS when qlmanage fails or produces no output
    let ffmpeg_bin = find_ffmpeg_binary();
    let scale_filter = format!("scale={0}:{0}:force_original_aspect_ratio=decrease", max_size);
    let mut cmd = Command::new(&ffmpeg_bin);
    cmd.arg("-ss")
        .arg("00:00:00")
        .arg("-i")
        .arg(video_path)
        .arg("-vframes")
        .arg("1")
        .arg("-vf")
        .arg(&scale_filter)
        .arg("-y")
        .arg(output_path);

    let status = crate::processing::run_command_with_timeout(
        &mut cmd,
        std::time::Duration::from_secs(10),
    );

    match &status {
        Ok(output)
            if output.status.success()
                && output_path.metadata().map(|m| m.len() > 0).unwrap_or(false) =>
        {
            return Ok(());
        }
        Ok(output) => {
            let _ = fs::remove_file(output_path);
            errors.push(format!(
                "ffmpeg ({}) failed with exit status {} for {}. stdout: '{}', stderr: '{}'",
                ffmpeg_bin.display(),
                output.status,
                video_path.display(),
                String::from_utf8_lossy(&output.stdout),
                String::from_utf8_lossy(&output.stderr)
            ));
        }
        Err(e) => {
            let _ = fs::remove_file(output_path);
            errors.push(format!(
                "ffmpeg ({}) timed out/failed for {}: {}",
                ffmpeg_bin.display(),
                video_path.display(),
                e
            ));
        }
    }

    anyhow::bail!(
        "Failed to generate video thumbnail for {}: {}",
        video_path.display(),
        errors.join(" | ")
    )
}

pub fn generate_thumbnail_image(photo: &Photo, output_path: &Path) -> anyhow::Result<()> {
    if let Some(parent) = output_path.parent() {
        fs::create_dir_all(parent)?;
    }

    let path = Path::new(&photo.path);
    let ext = path.extension().and_then(|s| s.to_str()).unwrap_or("").to_lowercase();

    if is_markdown(&ext) {
        let svg = r##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200" width="200" height="200"><rect width="200" height="200" rx="16" fill="#1e293b"/><path d="M60 40h50l30 30v90a8 8 0 0 1-8 8H60a8 8 0 0 1-8-8V48a8 8 0 0 1 8-8z" fill="#334155"/><path d="M110 40v30h30" fill="#64748b"/><line x1="70" y1="95" x2="130" y2="95" stroke="#94a3b8" stroke-width="6" stroke-linecap="round"/><line x1="70" y1="115" x2="130" y2="115" stroke="#94a3b8" stroke-width="6" stroke-linecap="round"/><line x1="70" y1="135" x2="105" y2="135" stroke="#94a3b8" stroke-width="6" stroke-linecap="round"/></svg>"##;
        fs::write(output_path, svg.as_bytes())?;
        return Ok(());
    }

    if is_video(&ext) {
        return generate_video_thumbnail(path, output_path, 400);
    }

    let processor = get_processor();
    processor.generate_thumbnail(photo, output_path)
}

pub fn get_preview_path(photo_path: &str, cache_dir: &Path, uncropped: bool) -> std::path::PathBuf {
    let path_hash = blake3::hash(photo_path.as_bytes()).to_string();
    let prefix = &path_hash[0..2];
    let suffix = if uncropped { "_uncropped" } else { "" };
    cache_dir.join("previews").join(prefix).join(format!("{}{}.jpg", path_hash, suffix))
}

pub fn get_preview_image(
    photo: &Photo,
    cache_dir: &Path,
    uncropped: bool,
) -> anyhow::Result<String> {
    let preview_path = get_preview_path(&photo.path, cache_dir, uncropped);
    let previews_dir = preview_path.parent().ok_or_else(|| anyhow::anyhow!("Invalid preview path parent"))?;
    fs::create_dir_all(previews_dir)?;

    if preview_path.exists() {
        // Update mtime to track usage for LRU-like cleanup
        let _ = filetime::set_file_mtime(&preview_path, filetime::FileTime::now());
        return Ok(preview_path.to_string_lossy().to_string());
    }

    let path = Path::new(&photo.path);
    let ext = path.extension().and_then(|s| s.to_str()).unwrap_or("").to_lowercase();

    if is_markdown(&ext) {
        return Ok(photo.path.clone());
    }

    if is_video(&ext) {
        if let Err(e) = generate_video_thumbnail(path, &preview_path, 2048) {
            eprintln!("Warning: video preview generation failed for {}: {}", path.display(), e);
            return Ok(photo.thumb_path.clone());
        }
        return Ok(preview_path.to_string_lossy().to_string());
    }

    let processor = get_processor();
    processor.generate_preview(photo, &preview_path, uncropped)?;

    // Cleanup old previews if count > 40 (aiming for ~10,000 total across 256 hash-based subdirectories)
    cleanup_previews(previews_dir, 40)?;

    Ok(preview_path.to_string_lossy().to_string())
}

pub fn cleanup_previews(dir: &Path, limit: usize) -> anyhow::Result<()> {
    let mut entries: Vec<_> = fs::read_dir(dir)?
        .filter_map(|e| e.ok())
        .filter(|e| e.path().is_file())
        .collect();

    if entries.len() <= limit {
        return Ok(());
    }

    entries.sort_by_key(|e| {
        e.metadata()
            .and_then(|m| m.modified())
            .unwrap_or(std::time::SystemTime::UNIX_EPOCH)
    });

    let to_delete = entries.len() - limit;
    for entry in entries.iter().take(to_delete) {
        let _ = fs::remove_file(entry.path());
    }

    Ok(())
}

pub fn is_video(ext: &str) -> bool {
    matches!(ext, "mp4" | "mov" | "m4v" | "mkv" | "avi" | "webm")
}

pub fn is_markdown(ext: &str) -> bool {
    matches!(ext, "md" | "markdown")
}

pub fn get_mime_type(ext: &str) -> String {
    match ext {
        "jpg" | "jpeg" => "image/jpeg".to_string(),
        "png" => "image/png".to_string(),
        "webp" => "image/webp".to_string(),
        "gif" => "image/gif".to_string(),
        "tiff" | "tif" => "image/tiff".to_string(),
        "heic" | "heif" => "image/heic".to_string(),
        "mp4" => "video/mp4".to_string(),
        "mov" => "video/quicktime".to_string(),
        "m4v" => "video/x-m4v".to_string(),
        "mkv" => "video/x-matroska".to_string(),
        "avi" => "video/x-msvideo".to_string(),
        "webm" => "video/webm".to_string(),
        "md" | "markdown" => "text/markdown".to_string(),
        _ => "application/octet-stream".to_string(),
    }
}
