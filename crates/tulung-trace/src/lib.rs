//! Mesin Tulung Trace SVG: gambar raster jadi vector SVG,
//! dikompilasi ke WebAssembly.
//!
//! Diekspos sebagai fungsi `#[wasm_bindgen]` yang dipanggil
//! shell web (`web/trace-svg`). Semua pemrosesan jalan di browser,
//! gambar pengguna tidak pernah diunggah ke server.

use vtracer::{ColorImage, Config};
use wasm_bindgen::prelude::*;

/// Versi tulung-trace yang sedang berjalan di browser.
#[wasm_bindgen]
pub fn tulung_version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}

/// Opsi trace dari slider halaman tool.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct TraceOptions {
    /// Jumlah warna maksimum (2..=64).
    pub colors: usize,
    /// Detail: 0 rendah, 1 sedang, 2 tinggi.
    pub detail: u8,
    /// Threshold kehalusan garis (0..=100).
    pub threshold: u8,
}

impl TraceOptions {
    pub fn new(colors: usize, detail: u8, threshold: u8) -> Self {
        Self {
            colors: colors.clamp(2, 64),
            detail: detail.min(2),
            threshold: threshold.min(100),
        }
    }

    fn config(&self) -> Config {
        let mut cfg = Config::default();
        cfg.max_colors = Some(self.colors);
        // Detail mengatur filter bintik dan ketelitian warna:
        // makin tinggi detail, makin kecil bintik yang dibuang.
        let (speckle, precision) = match self.detail {
            0 => (10, 5),
            2 => (2, 8),
            _ => (6, 6),
        };
        cfg.filter_speckle = speckle;
        cfg.color_precision = precision;
        // Threshold 0..=100 dipetakan ke toleransi penyederhanaan kurva:
        // makin besar, garis makin halus dan path makin sedikit.
        cfg.simplify = Some(f64::from(self.threshold) / 100.0 * 2.0);
        cfg
    }
}

/// Trace bytes gambar PNG/JPG menjadi string SVG.
pub fn trace_bytes(bytes: &[u8], options: TraceOptions) -> Result<String, String> {
    let img = image::load_from_memory(bytes)
        .map_err(|_| "File tidak terbaca. Pakai PNG atau JPG.".to_string())?;
    let rgba = img.to_rgba8();
    let (width, height) = (rgba.width() as usize, rgba.height() as usize);
    let color_image = ColorImage {
        pixels: rgba.into_raw(),
        width,
        height,
    };
    let pipeline = options
        .config()
        .build()
        .map_err(|_| "Pengaturan trace tidak valid.".to_string())?;
    pipeline
        .to_svg(&color_image)
        .map_err(|_| "Trace gagal. Coba gambar lain.".to_string())
}

/// Pintu masuk dari JavaScript: bytes gambar + opsi slider → SVG.
#[wasm_bindgen]
pub fn trace_image(
    bytes: &[u8],
    colors: usize,
    detail: u8,
    threshold: u8,
) -> Result<String, JsValue> {
    trace_bytes(bytes, TraceOptions::new(colors, detail, threshold))
        .map_err(|msg| JsValue::from_str(&msg))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn png_bytes() -> Vec<u8> {
        // Gambar uji 64x64: separuh merah, separuh biru.
        let mut img = image::RgbaImage::new(64, 64);
        for (x, _y, px) in img.enumerate_pixels_mut() {
            *px = if x < 32 {
                image::Rgba([220, 40, 40, 255])
            } else {
                image::Rgba([40, 60, 220, 255])
            };
        }
        let mut buf = std::io::Cursor::new(Vec::new());
        image::DynamicImage::ImageRgba8(img)
            .write_to(&mut buf, image::ImageFormat::Png)
            .unwrap();
        buf.into_inner()
    }

    #[test]
    fn trace_png_jadi_svg() {
        let svg = trace_bytes(&png_bytes(), TraceOptions::new(16, 1, 60)).unwrap();
        assert!(svg.contains("<svg"), "hasil bukan SVG: {svg:.80}");
        assert!(svg.contains("<path"), "SVG tanpa path: {svg:.80}");
    }

    #[test]
    fn file_rusak_error_indonesia() {
        let err = trace_bytes(b"bukan gambar", TraceOptions::new(16, 1, 60)).unwrap_err();
        assert_eq!(err, "File tidak terbaca. Pakai PNG atau JPG.");
    }

    #[test]
    fn opsi_dijepit_ke_rentang() {
        let o = TraceOptions::new(999, 9, 250);
        assert_eq!((o.colors, o.detail, o.threshold), (64, 2, 100));
    }
}
