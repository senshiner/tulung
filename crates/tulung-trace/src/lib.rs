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
        // Jumlah warna dibatasi posterize() sebelum trace, bukan
        // AutoQuantize vtracer yang melebur gradasi. Selisih layer
        // minimum dibuat kecil supaya pita gradasi berdekatan
        // tidak digabung lagi oleh clustering.
        cfg.max_colors = None;
        cfg.layer_difference = 2;
        // Detail mengatur filter bintik: makin tinggi detail,
        // makin kecil bintik yang dibuang. Ketelitian warna selalu
        // maksimum karena warna sudah dikuantisasi posterize()
        // ke jumlah yang diminta; presisi rendah akan melebur
        // pita gradasi yang berdekatan lagi.
        cfg.filter_speckle = match self.detail {
            0 => 10,
            2 => 2,
            _ => 6,
        };
        cfg.color_precision = 8;
        // Threshold 0..=100 dipetakan ke toleransi penyederhanaan kurva:
        // makin besar, garis makin halus dan path makin sedikit.
        cfg.simplify = Some(f64::from(self.threshold) / 100.0 * 2.0);
        cfg
    }
}

/// Kuantisasi warna ke paling banyak `max_colors` warna (k-means
/// deterministik di atas histogram 5 bit per kanal).
///
/// Tanpa langkah ini pengelompokan warna vtracer melebur gradasi
/// mulus menjadi satu warna datar. Sesudah dikuantisasi, gradasi
/// menjadi pita-pita warna sejumlah warna yang diminta pengguna,
/// dan vtracer men-trace tiap pita apa adanya. Piksel transparan
/// tidak disentuh.
fn posterize(pixels: &mut [u8], max_colors: usize) {
    // Histogram: kunci 15 bit (5 bit per kanal) -> (jumlah, total RGB).
    let mut bins: std::collections::HashMap<u32, (u64, [u64; 3])> =
        std::collections::HashMap::new();
    for px in pixels.chunks_exact(4) {
        if px[3] == 0 {
            continue;
        }
        let key = ((px[0] as u32 >> 3) << 10) | ((px[1] as u32 >> 3) << 5) | (px[2] as u32 >> 3);
        let bin = bins.entry(key).or_insert((0, [0; 3]));
        bin.0 += 1;
        for c in 0..3 {
            bin.1[c] += px[c] as u64;
        }
    }
    if bins.len() <= max_colors {
        return;
    }
    // Titik data: rata-rata tiap bin, berbobot jumlah pikselnya.
    let mut points: Vec<([f64; 3], f64)> = bins
        .values()
        .map(|(n, total)| {
            (
                [
                    total[0] as f64 / *n as f64,
                    total[1] as f64 / *n as f64,
                    total[2] as f64 / *n as f64,
                ],
                *n as f64,
            )
        })
        .collect();
    points.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap());

    // Inisialisasi k-means++ deterministik (LCG benih tetap).
    let mut seed = 0x2545_F491_4F6C_DD1Du64;
    let mut rand = move || {
        seed = seed
            .wrapping_mul(6364136223846793005)
            .wrapping_add(1442695040888963407);
        (seed >> 33) as f64 / (1u64 << 31) as f64
    };
    let dist2 = |a: &[f64; 3], b: &[f64; 3]| {
        (a[0] - b[0]).powi(2) + (a[1] - b[1]).powi(2) + (a[2] - b[2]).powi(2)
    };
    let total_weight: f64 = points.iter().map(|p| p.1).sum();
    let mut centroids: Vec<[f64; 3]> = Vec::with_capacity(max_colors);
    let mut pick = rand() * total_weight;
    for (point, weight) in &points {
        pick -= weight;
        if pick <= 0.0 {
            centroids.push(*point);
            break;
        }
    }
    while centroids.len() < max_colors {
        let weights: Vec<f64> = points
            .iter()
            .map(|(point, weight)| {
                let nearest = centroids
                    .iter()
                    .map(|c| dist2(point, c))
                    .fold(f64::INFINITY, f64::min);
                nearest * weight
            })
            .collect();
        let sum: f64 = weights.iter().sum();
        if sum <= 0.0 {
            break;
        }
        let mut pick = rand() * sum;
        let mut chosen = points[points.len() - 1].0;
        for ((point, _), weight) in points.iter().zip(&weights) {
            pick -= weight;
            if pick <= 0.0 {
                chosen = *point;
                break;
            }
        }
        centroids.push(chosen);
    }

    // Iterasi Lloyd berbobot sampai centroid stabil.
    for _ in 0..16 {
        let mut sums = vec![([0f64; 3], 0f64); centroids.len()];
        for (point, weight) in &points {
            let nearest = centroids
                .iter()
                .enumerate()
                .min_by(|(_, a), (_, b)| dist2(point, a).partial_cmp(&dist2(point, b)).unwrap())
                .map(|(i, _)| i)
                .unwrap_or(0);
            for c in 0..3 {
                sums[nearest].0[c] += point[c] * weight;
            }
            sums[nearest].1 += weight;
        }
        let mut moved = false;
        for (centroid, (sum, weight)) in centroids.iter_mut().zip(&sums) {
            if *weight > 0.0 {
                let next = [sum[0] / weight, sum[1] / weight, sum[2] / weight];
                if dist2(centroid, &next) > 0.01 {
                    moved = true;
                }
                *centroid = next;
            }
        }
        if !moved {
            break;
        }
    }

    // Petakan tiap piksel ke centroid terdekat, dengan cache per bin.
    let palette: Vec<[u8; 3]> = centroids
        .iter()
        .map(|c| [c[0].round() as u8, c[1].round() as u8, c[2].round() as u8])
        .collect();
    let mut cache: std::collections::HashMap<u32, [u8; 3]> = std::collections::HashMap::new();
    for px in pixels.chunks_exact_mut(4) {
        if px[3] == 0 {
            continue;
        }
        let key = ((px[0] as u32 >> 3) << 10) | ((px[1] as u32 >> 3) << 5) | (px[2] as u32 >> 3);
        let color = *cache.entry(key).or_insert_with(|| {
            let point = [px[0] as f64, px[1] as f64, px[2] as f64];
            *palette
                .iter()
                .min_by(|a, b| {
                    let da = dist2(&point, &[a[0] as f64, a[1] as f64, a[2] as f64]);
                    let db = dist2(&point, &[b[0] as f64, b[1] as f64, b[2] as f64]);
                    da.partial_cmp(&db).unwrap()
                })
                .unwrap()
        });
        px[0] = color[0];
        px[1] = color[1];
        px[2] = color[2];
    }
}

/// Trace bytes gambar PNG/JPG menjadi string SVG.
pub fn trace_bytes(bytes: &[u8], options: TraceOptions) -> Result<String, String> {
    let img = image::load_from_memory(bytes)
        .map_err(|_| "File tidak terbaca. Pakai PNG atau JPG.".to_string())?;
    let rgba = img.to_rgba8();
    let (width, height) = (rgba.width() as usize, rgba.height() as usize);
    let mut pixels = rgba.into_raw();
    posterize(&mut pixels, options.colors);
    let color_image = ColorImage {
        pixels,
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
    fn gradasi_tidak_melebur_jadi_satu_warna() {
        // Gradasi mulus ungu ke krem 256x64: hasil trace harus
        // mempertahankan beberapa pita warna, bukan satu warna datar.
        let mut img = image::RgbaImage::new(256, 64);
        for (x, _y, px) in img.enumerate_pixels_mut() {
            let t = x as f32 / 255.0;
            let lerp = |a: f32, b: f32| (a + (b - a) * t).round() as u8;
            *px = image::Rgba([lerp(108.0, 244.0), lerp(76.0, 239.0), lerp(241.0, 229.0), 255]);
        }
        let mut buf = std::io::Cursor::new(Vec::new());
        image::DynamicImage::ImageRgba8(img)
            .write_to(&mut buf, image::ImageFormat::Png)
            .unwrap();
        let svg = trace_bytes(&buf.into_inner(), TraceOptions::new(16, 1, 60)).unwrap();
        let fills: std::collections::HashSet<&str> = svg
            .match_indices("fill=\"")
            .map(|(i, _)| &svg[i + 6..i + 13])
            .collect();
        assert!(
            fills.len() >= 8,
            "gradasi melebur: hanya {} warna {}",
            fills.len(),
            fills.iter().copied().collect::<Vec<_>>().join(",")
        );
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
