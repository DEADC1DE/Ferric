//! Only explicit preview clicks call this command. Never follow a redirect or
//! give the WebView a remote image URL. Decode and resize before returning a PNG.
use base64::{engine::general_purpose::STANDARD, Engine};
use image::{ImageFormat, ImageReader, Limits};
use std::{io::Cursor, net::SocketAddr, time::Duration};

const MAX_BYTES: usize = 1024 * 1024;

fn public_address(addr: &SocketAddr) -> bool {
    let std::net::IpAddr::V4(ip) = addr.ip() else {
        return false;
    };
    let [a, b, c, _] = ip.octets();
    !super::is_local_host(&ip.to_string())
        && !ip.is_documentation()
        && a != 0
        && a < 224
        && !matches!((a, b, c), (192, 0, 0) | (192, 88, 99) | (198, 18..=19, _))
}

fn thumbnail(data: Vec<u8>) -> Option<String> {
    let mut reader = ImageReader::new(Cursor::new(data))
        .with_guessed_format()
        .ok()?;
    if !matches!(reader.format(), Some(ImageFormat::Png | ImageFormat::Jpeg)) {
        return None;
    }
    let mut limits = Limits::default();
    limits.max_image_width = Some(2048);
    limits.max_image_height = Some(2048);
    limits.max_alloc = Some(32 * 1024 * 1024);
    reader.limits(limits);
    let image = reader.decode().ok()?.thumbnail(96, 96);
    let mut out = Cursor::new(Vec::new());
    image.write_to(&mut out, ImageFormat::Png).ok()?;
    Some(format!(
        "data:image/png;base64,{}",
        STANDARD.encode(out.into_inner())
    ))
}

async fn download(url: String) -> Option<Vec<u8>> {
    if url.len() > 350 {
        return None;
    }
    let url = reqwest::Url::parse(&url).ok()?;
    let host = url.domain()?;
    if url.scheme() != "https"
        || url.port().is_some()
        || !url.username().is_empty()
        || url.password().is_some()
        || !host.contains('.')
        || super::is_local_host(host)
    {
        return None;
    }
    let addresses: Vec<_> = tokio::net::lookup_host((host, 443))
        .await
        .ok()?
        .filter(SocketAddr::is_ipv4)
        .collect();
    if addresses.is_empty() || !addresses.iter().all(public_address) {
        return None;
    }
    let client = reqwest::Client::builder()
        .no_proxy()
        .https_only(true)
        .redirect(reqwest::redirect::Policy::none())
        .resolve_to_addrs(host, &addresses)
        .build()
        .ok()?;
    let mut response = client.get(url).send().await.ok()?;
    if !response.status().is_success()
        || response
            .content_length()
            .is_some_and(|s| s > MAX_BYTES as u64)
    {
        return None;
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.ok()? {
        if bytes.len() + chunk.len() > MAX_BYTES {
            return None;
        }
        bytes.extend_from_slice(&chunk);
    }
    Some(bytes)
}

#[tauri::command]
pub async fn fetch_avatar(url: String) -> Result<String, ()> {
    let bytes = tokio::time::timeout(Duration::from_secs(8), download(url))
        .await
        .map_err(|_| ())?
        .ok_or(())?;
    tokio::task::spawn_blocking(move || thumbnail(bytes))
        .await
        .map_err(|_| ())?
        .ok_or(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn avatar_images_are_bounded_and_reencoded() {
        for addr in [
            "127.0.0.1:443",
            "10.0.0.1:443",
            "169.254.169.254:443",
            "100.64.1.1:443",
            "[::1]:443",
        ] {
            assert!(!public_address(&addr.parse().unwrap()));
        }
        assert!(thumbnail(b"<svg/>".to_vec()).is_none());
        for width in [128, 2049] {
            let mut out = Cursor::new(Vec::new());
            image::DynamicImage::new_rgb8(width, 32)
                .write_to(&mut out, ImageFormat::Png)
                .unwrap();
            let result = thumbnail(out.into_inner());
            assert_eq!(result.is_some(), width == 128);
        }
    }
}
