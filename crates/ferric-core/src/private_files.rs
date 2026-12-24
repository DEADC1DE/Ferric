//! Files with passwords, keys and chats belong to their owner only. Without this, other users of
//! the machine can read them on Unix; on Windows the folder's own access rights apply. A file
//! system without access modes refuses the change, which must not keep Ferric from starting.

use std::path::Path;

/// Creates the database `path` with access for its owner only, or restricts it when it exists.
/// SQLite gives its journal the same mode.
pub fn private_db(path: &Path) {
    if path == Path::new(":memory:") {
        return;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        let _ = std::fs::OpenOptions::new().append(true).create(true).mode(0o600).open(path);
    }
    restrict_file(path);
}

/// Takes the access of others away from an existing file.
pub fn restrict_file(path: &Path) {
    set_mode(path, 0o600);
}

/// Creates the folder `path` with access for its owner only, or restricts it when it exists.
pub fn private_dir(path: &Path) {
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        let _ = std::fs::DirBuilder::new().recursive(true).mode(0o700).create(path);
    }
    set_mode(path, 0o700);
}

fn set_mode(path: &Path, mode: u32) {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(path, std::fs::Permissions::from_mode(mode));
    }
    #[cfg(not(unix))]
    let _ = (path, mode);
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::fs;
    use std::os::unix::fs::PermissionsExt;

    fn mode(path: &Path) -> u32 {
        fs::metadata(path).unwrap().permissions().mode() & 0o777
    }

    #[test]
    fn new_and_existing_files_and_folders_are_private() {
        let dir = std::env::temp_dir().join(format!("ferric-private-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        private_dir(&dir);
        assert_eq!(mode(&dir), 0o700);
        fs::set_permissions(&dir, fs::Permissions::from_mode(0o755)).unwrap();
        private_dir(&dir);
        assert_eq!(mode(&dir), 0o700);

        let db = dir.join("ferric.db");
        drop(crate::server_store::ServerStore::open(&db).unwrap());
        assert_eq!(mode(&db), 0o600);
        fs::set_permissions(&db, fs::Permissions::from_mode(0o644)).unwrap();
        let size = fs::metadata(&db).unwrap().len();
        drop(crate::server_store::ServerStore::open(&db).unwrap());
        assert_eq!(mode(&db), 0o600);
        assert_eq!(fs::metadata(&db).unwrap().len(), size);

        let pins = dir.join("ferric-tls-pins.txt");
        crate::config_loader::save_tls_pin(&pins, "one.example.invalid:6697", "ab").unwrap();
        assert_eq!(mode(&pins), 0o600);
        restrict_file(&dir.join("missing.txt"));
        assert!(!dir.join("missing.txt").exists());
        let _ = fs::remove_dir_all(&dir);
    }
}
