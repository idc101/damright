use std::path::Path;
use image::{DynamicImage, GenericImageView, ImageBuffer, ImageFormat, Rgb};
use image::codecs::jpeg::JpegEncoder;
use rusqlite::Connection;
use serde::Deserialize;
use crate::models::Photo;
use crate::processing::image::RustImageProcessor;

#[derive(Deserialize, Debug, Clone)]
pub struct CollagePlacement {
    pub photo_id: String,
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    #[serde(default = "default_fit_mode")]
    pub fit_mode: String, // "contain" | "cover"
}

fn default_fit_mode() -> String {
    "contain".to_string()
}

#[derive(Deserialize, Debug, Clone)]
pub struct CollageExportConfig {
    pub canvas_width: u32,
    pub canvas_height: u32,
    #[serde(default = "default_bg_color")]
    pub background_color: String, // "#FFFFFF"
    pub output_path: String,
    #[serde(default = "default_format")]
    pub format: String, // "jpeg" | "png"
    pub jpeg_quality: Option<u8>,
    pub placements: Vec<CollagePlacement>,
}

fn default_bg_color() -> String {
    "#FFFFFF".to_string()
}

fn default_format() -> String {
    "jpeg".to_string()
}

pub fn parse_hex_rgb(hex: &str) -> Rgb<u8> {
    let trimmed = hex.trim().trim_start_matches('#');
    if trimmed.len() == 6 {
        if let (Ok(r), Ok(g), Ok(b)) = (
            u8::from_str_radix(&trimmed[0..2], 16),
            u8::from_str_radix(&trimmed[2..4], 16),
            u8::from_str_radix(&trimmed[4..6], 16),
        ) {
            return Rgb([r, g, b]);
        }
    } else if trimmed.len() == 3 {
        if let (Ok(r), Ok(g), Ok(b)) = (
            u8::from_str_radix(&trimmed[0..1], 16),
            u8::from_str_radix(&trimmed[1..2], 16),
            u8::from_str_radix(&trimmed[2..3], 16),
        ) {
            return Rgb([r * 17, g * 17, b * 17]);
        }
    }
    Rgb([255, 255, 255])
}

fn is_non_image(photo: &Photo) -> bool {
    let ext = Path::new(&photo.path)
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_lowercase();
    photo.mime_type.starts_with("video/")
        || photo.mime_type == "text/markdown"
        || matches!(ext.as_str(), "mp4" | "mov" | "m4v" | "avi" | "mkv" | "webm" | "md" | "markdown")
}

/// Blits `src` onto `canvas` at `(dst_x, dst_y)`, compositing alpha over `bg_color` if present.
fn blit_onto_canvas(
    canvas: &mut ImageBuffer<Rgb<u8>, Vec<u8>>,
    src: &DynamicImage,
    dst_x: i64,
    dst_y: i64,
    bg_color: Rgb<u8>,
) {
    let (cw, ch) = canvas.dimensions();
    let (sw, sh) = src.dimensions();

    if src.color().has_alpha() {
        let rgba = src.to_rgba8();
        for sy in 0..sh {
            let ty = dst_y + sy as i64;
            if ty < 0 || ty >= ch as i64 {
                continue;
            }
            for sx in 0..sw {
                let tx = dst_x + sx as i64;
                if tx < 0 || tx >= cw as i64 {
                    continue;
                }
                let p = rgba.get_pixel(sx, sy);
                let alpha = p[3] as f32 / 255.0;
                if alpha >= 0.999 {
                    canvas.put_pixel(tx as u32, ty as u32, Rgb([p[0], p[1], p[2]]));
                } else if alpha > 0.0 {
                    let inv = 1.0 - alpha;
                    let r = (p[0] as f32 * alpha + bg_color[0] as f32 * inv).round() as u8;
                    let g = (p[1] as f32 * alpha + bg_color[1] as f32 * inv).round() as u8;
                    let b = (p[2] as f32 * alpha + bg_color[2] as f32 * inv).round() as u8;
                    canvas.put_pixel(tx as u32, ty as u32, Rgb([r, g, b]));
                }
            }
        }
    } else {
        let rgb = src.to_rgb8();
        for sy in 0..sh {
            let ty = dst_y + sy as i64;
            if ty < 0 || ty >= ch as i64 {
                continue;
            }
            for sx in 0..sw {
                let tx = dst_x + sx as i64;
                if tx < 0 || tx >= cw as i64 {
                    continue;
                }
                canvas.put_pixel(tx as u32, ty as u32, *rgb.get_pixel(sx, sy));
            }
        }
    }
}

/// Renders and exports a collage image to `config.output_path`.
pub fn export_collage(
    conn: &Connection,
    config: CollageExportConfig,
    progress_cb: Option<Box<dyn Fn(crate::processing::ProgressPayload) + Send + Sync>>,
) -> anyhow::Result<String> {
    if config.canvas_width == 0 || config.canvas_height == 0 {
        anyhow::bail!("Collage canvas dimensions must be greater than zero");
    }
    if config.canvas_width > 16384 || config.canvas_height > 16384 {
        anyhow::bail!("Collage canvas dimensions cannot exceed 16384px");
    }
    if config.placements.is_empty() {
        anyhow::bail!("Collage must contain at least one photo");
    }
    if config.output_path.trim().is_empty() {
        anyhow::bail!("Output path cannot be empty");
    }

    let bg_color = parse_hex_rgb(&config.background_color);
    let mut canvas: ImageBuffer<Rgb<u8>, Vec<u8>> =
        ImageBuffer::from_pixel(config.canvas_width, config.canvas_height, bg_color);

    let processor = RustImageProcessor;
    let total = config.placements.len() + 1; // +1 for final encoding step

    for (idx, placement) in config.placements.iter().enumerate() {
        let photo = match crate::db::photo_repo::get_by_id(conn, &placement.photo_id) {
            Ok(p) => p,
            Err(e) => {
                eprintln!("Collage warning: photo {} not found in DB: {}", placement.photo_id, e);
                continue;
            }
        };

        if is_non_image(&photo) {
            eprintln!("Collage warning: skipping non-image file: {}", photo.path);
            continue;
        }

        let src_path = Path::new(&photo.path);
        if !src_path.exists() {
            eprintln!("Collage warning: source file missing on disk: {}", photo.path);
            continue;
        }

        let filename = src_path.file_name().and_then(|s| s.to_str()).unwrap_or("photo");
        if let Some(ref cb) = progress_cb {
            cb(crate::processing::ProgressPayload {
                message: format!("Compositing {} ({}/{})", filename, idx + 1, config.placements.len()),
                current: idx + 1,
                total,
            });
        }

        let box_w = placement.width.round().max(1.0) as u32;
        let box_h = placement.height.round().max(1.0) as u32;
        let box_x = placement.x.round() as i64;
        let box_y = placement.y.round() as i64;

        let loaded = match processor.load_image(src_path) {
            Ok(img) => img,
            Err(e) => {
                eprintln!("Collage warning: failed to load {}: {}", photo.path, e);
                continue;
            }
        };

        let img = processor.apply_adjustments(loaded, &photo, true);
        let (img_w, img_h) = img.dimensions();
        if img_w == 0 || img_h == 0 {
            continue;
        }

        if placement.fit_mode == "cover" {
            // Scale to cover target box, then center-crop to exact (box_w, box_h)
            let scale_w = box_w as f64 / img_w as f64;
            let scale_h = box_h as f64 / img_h as f64;
            let scale = scale_w.max(scale_h);
            let scaled_w = ((img_w as f64 * scale).round() as u32).max(box_w);
            let scaled_h = ((img_h as f64 * scale).round() as u32).max(box_h);

            let resized = processor.resize_image(img, scaled_w, scaled_h, true)?;
            let crop_x = (scaled_w.saturating_sub(box_w)) / 2;
            let crop_y = (scaled_h.saturating_sub(box_h)) / 2;
            let cropped = resized.crop_imm(crop_x, crop_y, box_w, box_h);
            blit_onto_canvas(&mut canvas, &cropped, box_x, box_y, bg_color);
        } else {
            // "contain": preserve exact natural aspect ratio inside (box_w, box_h),
            // centering any slack so background white space remains symmetric and distortion is impossible.
            let scale_w = box_w as f64 / img_w as f64;
            let scale_h = box_h as f64 / img_h as f64;
            let scale = scale_w.min(scale_h);
            let draw_w = ((img_w as f64 * scale).round() as u32).clamp(1, box_w);
            let draw_h = ((img_h as f64 * scale).round() as u32).clamp(1, box_h);

            let resized = processor.resize_image(img, draw_w, draw_h, true)?;
            let offset_x = box_x + ((box_w.saturating_sub(draw_w)) / 2) as i64;
            let offset_y = box_y + ((box_h.saturating_sub(draw_h)) / 2) as i64;
            blit_onto_canvas(&mut canvas, &resized, offset_x, offset_y, bg_color);
        }
    }

    if let Some(ref cb) = progress_cb {
        cb(crate::processing::ProgressPayload {
            message: "Encoding collage image...".to_string(),
            current: total,
            total,
        });
    }

    let output_path = Path::new(&config.output_path);
    if let Some(parent) = output_path.parent() {
        if !parent.as_os_str().is_empty() {
            std::fs::create_dir_all(parent)?;
        }
    }

    let format_lower = config.format.to_lowercase();
    let is_png = format_lower == "png"
        || output_path
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| e.eq_ignore_ascii_case("png"))
            .unwrap_or(false);

    if is_png {
        DynamicImage::ImageRgb8(canvas).save_with_format(output_path, ImageFormat::Png)?;
    } else {
        let file = std::fs::File::create(output_path)?;
        let mut writer = std::io::BufWriter::new(file);
        let q = config.jpeg_quality.unwrap_or(92).clamp(1, 100);
        let mut encoder = JpegEncoder::new_with_quality(&mut writer, q);
        encoder.encode_image(&DynamicImage::ImageRgb8(canvas))?;
    }

    Ok(config.output_path)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;
    use crate::db::init_db;
    use crate::db::photo_repo::insert;

    fn create_solid_image(path: &Path, width: u32, height: u32, color: Rgb<u8>) -> anyhow::Result<()> {
        let buf = ImageBuffer::from_pixel(width, height, color);
        DynamicImage::ImageRgb8(buf).save(path)?;
        Ok(())
    }

    #[test]
    fn test_parse_hex_rgb() {
        assert_eq!(parse_hex_rgb("#FFFFFF"), Rgb([255, 255, 255]));
        assert_eq!(parse_hex_rgb("#000000"), Rgb([0, 0, 0]));
        assert_eq!(parse_hex_rgb("#1a2b3c"), Rgb([0x1a, 0x2b, 0x3c]));
        assert_eq!(parse_hex_rgb("#f0a"), Rgb([0xff, 0x00, 0xaa]));
        assert_eq!(parse_hex_rgb("invalid"), Rgb([255, 255, 255]));
    }

    #[test]
    fn test_export_collage_mixed_orientations_png_with_whitespace() -> anyhow::Result<()> {
        let dir = tempdir()?;
        let conn = init_db(dir.path())?;

        let land_path = dir.path().join("landscape.png");
        let port_path = dir.path().join("portrait.png");
        create_solid_image(&land_path, 300, 200, Rgb([220, 40, 40]))?;
        create_solid_image(&port_path, 200, 300, Rgb([40, 80, 220]))?;

        let p_land = Photo {
            id: "land".to_string(),
            path: land_path.to_string_lossy().to_string(),
            thumb_path: "t1".to_string(),
            mime_type: "image/png".to_string(),
            width: Some(300),
            height: Some(200),
            ..Photo::default_for_test()
        };
        let p_port = Photo {
            id: "port".to_string(),
            path: port_path.to_string_lossy().to_string(),
            thumb_path: "t2".to_string(),
            mime_type: "image/png".to_string(),
            width: Some(200),
            height: Some(300),
            ..Photo::default_for_test()
        };
        insert(&conn, &p_land)?;
        insert(&conn, &p_port)?;

        let out_path = dir.path().join("out").join("collage.png");
        let config = CollageExportConfig {
            canvas_width: 600,
            canvas_height: 400,
            background_color: "#FFFFFF".to_string(),
            output_path: out_path.to_string_lossy().to_string(),
            format: "png".to_string(),
            jpeg_quality: None,
            placements: vec![
                // Place landscape in left box
                CollagePlacement {
                    photo_id: "land".to_string(),
                    x: 40.0,
                    y: 100.0,
                    width: 300.0,
                    height: 200.0,
                    fit_mode: "contain".to_string(),
                },
                // Place portrait in right box (intentionally wider box so contain adds horizontal whitespace)
                CollagePlacement {
                    photo_id: "port".to_string(),
                    x: 360.0,
                    y: 100.0,
                    width: 200.0,
                    height: 200.0,
                    fit_mode: "contain".to_string(),
                },
            ],
        };

        let returned = export_collage(&conn, config, None)?;
        assert_eq!(returned, out_path.to_string_lossy().to_string());
        assert!(out_path.exists());

        let result = image::open(&out_path)?.to_rgb8();
        assert_eq!(result.dimensions(), (600, 400));

        // Top margin should be pure white
        assert_eq!(*result.get_pixel(10, 10), Rgb([255, 255, 255]));
        // Inside landscape placement should be red
        assert_eq!(*result.get_pixel(190, 200), Rgb([220, 40, 40]));
        // Center of portrait placement should be blue
        assert_eq!(*result.get_pixel(460, 200), Rgb([40, 80, 220]));
        // Left edge of portrait's wider 200x200 box should be white space (portrait scaled to 133x200 centered at x=360+33=393)
        assert_eq!(*result.get_pixel(365, 200), Rgb([255, 255, 255]));

        Ok(())
    }

    #[test]
    fn test_export_collage_jpeg_cover_and_custom_bg() -> anyhow::Result<()> {
        let dir = tempdir()?;
        let conn = init_db(dir.path())?;

        let img_path = dir.path().join("wide.png");
        create_solid_image(&img_path, 400, 100, Rgb([20, 180, 60]))?;

        let photo = Photo {
            id: "wide".to_string(),
            path: img_path.to_string_lossy().to_string(),
            thumb_path: "t1".to_string(),
            mime_type: "image/png".to_string(),
            width: Some(400),
            height: Some(100),
            ..Photo::default_for_test()
        };
        insert(&conn, &photo)?;

        let out_path = dir.path().join("collage.jpg");
        let config = CollageExportConfig {
            canvas_width: 400,
            canvas_height: 400,
            background_color: "#102030".to_string(),
            output_path: out_path.to_string_lossy().to_string(),
            format: "jpeg".to_string(),
            jpeg_quality: Some(95),
            placements: vec![CollagePlacement {
                photo_id: "wide".to_string(),
                x: 100.0,
                y: 100.0,
                width: 200.0,
                height: 200.0,
                fit_mode: "cover".to_string(),
            }],
        };

        export_collage(&conn, config, None)?;
        assert!(out_path.exists());

        let result = image::open(&out_path)?.to_rgb8();
        assert_eq!(result.dimensions(), (400, 400));

        // Background corner near custom dark blue-gray (allowing JPEG compression tolerance)
        let bg = result.get_pixel(10, 10);
        assert!((bg[0] as i32 - 0x10).abs() <= 5);
        assert!((bg[1] as i32 - 0x20).abs() <= 5);
        assert!((bg[2] as i32 - 0x30).abs() <= 5);

        // Inside cover placement should be filled with green even at top edge of the square box
        let fg = result.get_pixel(200, 110);
        assert!(fg[1] > 150 && fg[0] < 50);

        Ok(())
    }

    #[test]
    fn test_export_collage_applies_crop_and_skips_missing_or_video() -> anyhow::Result<()> {
        let dir = tempdir()?;
        let conn = init_db(dir.path())?;

        // Two-tone image: left half black, right half yellow. Crop to right half only.
        let split_path = dir.path().join("split.png");
        let mut buf = ImageBuffer::from_pixel(200, 200, Rgb([0, 0, 0]));
        for y in 0..200 {
            for x in 100..200 {
                buf.put_pixel(x, y, Rgb([250, 230, 20]));
            }
        }
        DynamicImage::ImageRgb8(buf).save(&split_path)?;

        let p_cropped = Photo {
            id: "cropped".to_string(),
            path: split_path.to_string_lossy().to_string(),
            thumb_path: "t1".to_string(),
            mime_type: "image/png".to_string(),
            crop_left: Some(0.5),
            crop_right: Some(1.0),
            crop_top: Some(0.0),
            crop_bottom: Some(1.0),
            ..Photo::default_for_test()
        };
        let p_video = Photo {
            id: "vid".to_string(),
            path: dir.path().join("clip.mp4").to_string_lossy().to_string(),
            thumb_path: "t2".to_string(),
            mime_type: "video/mp4".to_string(),
            ..Photo::default_for_test()
        };
        insert(&conn, &p_cropped)?;
        insert(&conn, &p_video)?;

        let out_path = dir.path().join("cropped_collage.png");
        let config = CollageExportConfig {
            canvas_width: 200,
            canvas_height: 200,
            background_color: "#FFFFFF".to_string(),
            output_path: out_path.to_string_lossy().to_string(),
            format: "png".to_string(),
            jpeg_quality: None,
            placements: vec![
                CollagePlacement {
                    photo_id: "cropped".to_string(),
                    x: 50.0,
                    y: 0.0,
                    width: 100.0,
                    height: 200.0,
                    fit_mode: "contain".to_string(),
                },
                CollagePlacement {
                    photo_id: "vid".to_string(),
                    x: 0.0,
                    y: 0.0,
                    width: 50.0,
                    height: 50.0,
                    fit_mode: "contain".to_string(),
                },
                CollagePlacement {
                    photo_id: "nonexistent".to_string(),
                    x: 150.0,
                    y: 0.0,
                    width: 50.0,
                    height: 50.0,
                    fit_mode: "contain".to_string(),
                },
            ],
        };

        export_collage(&conn, config, None)?;
        let result = image::open(&out_path)?.to_rgb8();
        // Center of cropped image should be yellow (from right half), not black
        assert_eq!(*result.get_pixel(100, 100), Rgb([250, 230, 20]));
        Ok(())
    }
}
