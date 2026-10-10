//! Read a QR code from a screenshot: the code may sit anywhere in the image, among other content.

use anyhow::{Context, Result, bail};
use image::{DynamicImage, GrayImage, imageops::FilterType};

/// The text of the first QR code found in an encoded image (PNG, JPEG, WebP).
pub fn decode(bytes: &[u8]) -> Result<String> {
    let img = image::load_from_memory(bytes).context("not an image (use PNG, JPEG or WebP)")?;
    decode_image(&img).context("no QR code found in the image")
}

fn decode_image(img: &DynamicImage) -> Option<String> {
    let gray = img.to_luma8();
    let (w, h) = gray.dimensions();
    let longest = w.max(h);
    // Retina grabs are large and small crops are tiny; the detector likes ~1-2k pixels.
    let mut sizes = vec![longest];
    for s in [1600, 1000, 600] {
        if s < longest {
            sizes.push(s);
        }
    }
    if longest < 500 {
        sizes.push(longest * 3);
    }
    for size in sizes {
        let scaled = if size == longest {
            gray.clone()
        } else {
            let f = size as f32 / longest as f32;
            image::imageops::resize(
                &gray,
                ((w as f32 * f) as u32).max(1),
                ((h as f32 * f) as u32).max(1),
                FilterType::Triangle,
            )
        };
        if let Some(t) = scan(scaled.clone()) {
            return Some(t);
        }
        // Light-on-dark codes (dark mode pages).
        let mut inverted = scaled;
        image::imageops::invert(&mut inverted);
        if let Some(t) = scan(inverted) {
            return Some(t);
        }
    }
    None
}

fn scan(img: GrayImage) -> Option<String> {
    let mut prepared = rqrr::PreparedImage::prepare(img);
    prepared
        .detect_grids()
        .into_iter()
        .find_map(|g| g.decode().ok().map(|(_, text)| text))
}

/// Let the user drag a region of the screen (macOS), then read the QR in it.
/// `Ok(None)` when they cancelled with Escape.
pub async fn scan_screen() -> Result<Option<String>> {
    if !cfg!(target_os = "macos") {
        bail!("scanning the screen works on macOS; drop or paste a screenshot instead");
    }
    let path = crate::config::home()?.join(format!("qr-scan-{}.png", std::process::id()));
    let status = tokio::process::Command::new("/usr/sbin/screencapture")
        .args(["-i", "-x", "-o"])
        .arg(&path)
        .status()
        .await
        .context("run screencapture")?;
    let bytes = std::fs::read(&path).ok().filter(|_| status.success());
    let _ = std::fs::remove_file(&path);
    let Some(bytes) = bytes else {
        return Ok(None);
    };
    decode(&bytes).map(Some).context(
        "no QR code in the selected area (if the capture showed only the desktop, allow Pubkeychain in System Settings → Privacy & Security → Screen Recording)",
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::{Luma, RgbImage};

    fn qr_png_in_noise(text: &str, invert: bool) -> Vec<u8> {
        let code = qrcode::QrCode::new(text.as_bytes()).unwrap();
        let qr: GrayImage = code.render::<Luma<u8>>().module_dimensions(6, 6).build();
        // A loose screenshot: the code off-centre on a busier, larger canvas.
        let mut canvas = RgbImage::from_fn(1400, 900, |x, y| {
            let v = if (x / 40 + y / 40) % 2 == 0 { 235 } else { 205 };
            image::Rgb([v, v, (v as u32 * 9 / 10) as u8])
        });
        for (x, y, p) in qr.enumerate_pixels() {
            let v = if invert { 255 - p.0[0] } else { p.0[0] };
            canvas.put_pixel(x + 700, y + 180, image::Rgb([v, v, v]));
        }
        let mut out = std::io::Cursor::new(Vec::new());
        DynamicImage::ImageRgb8(canvas)
            .write_to(&mut out, image::ImageFormat::Png)
            .unwrap();
        out.into_inner()
    }

    #[test]
    fn finds_a_qr_inside_a_larger_screenshot() {
        let uri = "otpauth://totp/GitHub:ovi?secret=JBSWY3DPEHPK3PXP&issuer=GitHub";
        assert_eq!(decode(&qr_png_in_noise(uri, false)).unwrap(), uri);
        assert_eq!(decode(&qr_png_in_noise(uri, true)).unwrap(), uri);
    }

    #[test]
    fn says_when_there_is_no_code() {
        let mut out = std::io::Cursor::new(Vec::new());
        DynamicImage::ImageRgb8(RgbImage::new(200, 100))
            .write_to(&mut out, image::ImageFormat::Png)
            .unwrap();
        assert!(decode(&out.into_inner()).is_err());
    }
}
