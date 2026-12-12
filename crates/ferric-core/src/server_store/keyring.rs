//! The desktop holds a random wrapping key, never the master password.
//! Removing the wrapped database key works even when the keyring is offline.
use super::{decrypt, encrypt};
use secret_service::{EncryptionType, SecretService};
use std::collections::HashMap;
use std::time::Duration;
use zeroize::Zeroizing;

type Key = Zeroizing<[u8; 32]>;

pub(super) fn wrap_key(key: &[u8; 32]) -> Option<Zeroizing<Vec<u8>>> {
    encrypt(&*desktop_key(true)?, key).ok().map(Zeroizing::new)
}

pub(super) fn unwrap_key(blob: &[u8]) -> Option<Zeroizing<Vec<u8>>> {
    decrypt(&*desktop_key(false)?, blob).ok().map(Zeroizing::new)
}

// Store opening is synchronous and can run inside Tauri's Tokio context.
// Keep the D-Bus runtime separate and bound the wait for an unresponsive desktop.
fn desktop_key(create: bool) -> Option<Key> {
    std::thread::Builder::new()
        .spawn(move || {
            let rt = tokio::runtime::Builder::new_current_thread()
                .enable_all()
                .build()
                .ok()?;
            rt.block_on(async {
                let wait = Duration::from_secs(if create { 15 } else { 3 });
                tokio::time::timeout(wait, access_keyring(create))
                    .await
                    .ok()?
            })
        })
        .ok()?
        .join()
        .ok()?
}

async fn access_keyring(create: bool) -> Option<Key> {
    let service = SecretService::connect(EncryptionType::Dh).await.ok()?;
    let attrs = HashMap::from([
        ("application", "com.ferric.app"),
        ("purpose", "login-wrap-v1"),
    ]);
    let found = service.search_items(attrs.clone()).await.ok()?;
    let mut key = Zeroizing::new([0; 32]);
    if let Some(item) = found.unlocked.first() {
        let secret = Zeroizing::new(item.get_secret().await.ok()?);
        if secret.len() != key.len() {
            return None;
        }
        key.copy_from_slice(&secret);
    } else {
        // Never prompt to unlock, replace a locked item or create anything on startup.
        if !create || !found.locked.is_empty() {
            return None;
        }
        let collection = service.get_default_collection().await.ok()?;
        if collection.is_locked().await.ok()? {
            return None;
        }
        getrandom::fill(&mut key[..]).ok()?;
        collection
            .create_item(
                "Ferric login key",
                attrs,
                &key[..],
                false,
                "application/octet-stream",
            )
            .await
            .ok()?;
    }
    Some(key)
}
