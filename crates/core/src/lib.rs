use serde_json::Value;
pub fn validate_command(request: &Value) -> Result<(), String> {
    let action = request["action"].as_str().ok_or("INVALID")?;
    if !matches!(
        action,
        "state"
            | "invite"
            | "pair"
            | "approve"
            | "permissions"
            | "autoAccept"
            | "transfer"
            | "forget"
            | "openFolder"
            | "preview"
            | "openLink"
            | "discard"
            | "copy"
            | "save"
            | "recovery"
            | "refresh"
            | "stop"
            | "control"
            | "monitor"
            | "playback"
            | "sync"
            | "web"
            | "webStop"
            | "exit"
            | "pick"
            | "folderPick"
            | "dropped"
            | "bind"
            | "text"
            | "startup"
            | "tray"
    ) {
        return Err("DENIED".into());
    }
    if request.to_string().len() > 16384 {
        return Err("TOO_LARGE".into());
    }
    if matches!(
        action,
        "dropped" | "pick" | "text" | "playback" | "monitor" | "refresh"
    ) && request.get("pin").is_none()
    {
        return Err("IDENTITY".into());
    }
    if let Some(pin) = request.get("pin") {
        let value = pin.as_str().ok_or("INVALID")?;
        if value.len() != 64 || !value.bytes().all(|b| b.is_ascii_hexdigit()) {
            return Err("IDENTITY".into());
        }
    }
    if action == "sync" {
        validate_local_path(
            std::path::Path::new(request["folder"].as_str().ok_or("INVALID")?),
            true,
        )?;
    }
    Ok(())
}
pub fn validate_local_path(path: &std::path::Path, directory: bool) -> Result<(), String> {
    if !path.is_absolute() || path.parent().is_none() {
        return Err("DENIED".into());
    }
    for (index, p) in path.ancestors().enumerate() {
        let metadata = p.symlink_metadata().map_err(|_| "DENIED")?;
        if metadata.is_symlink()
            || (index == 0
                && (if directory {
                    !metadata.is_dir()
                } else {
                    !metadata.is_file()
                }))
        {
            return Err("DENIED".into());
        }
        #[cfg(windows)]
        {
            use std::os::windows::fs::MetadataExt;
            if metadata.file_attributes() & 0x400 != 0 {
                return Err("DENIED".into());
            }
        }
    }
    Ok(())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rejects_unbounded_operations() {
        assert!(validate_command(&serde_json::json!({"action":"exec"})).is_err());
        assert!(validate_command(&serde_json::json!({"action":"state"})).is_ok());
        assert!(validate_local_path(std::path::Path::new("../test"), false).is_err());
    }
    #[test]
    fn reads_shared_offer_fixture() {
        let f: Value = serde_json::from_str(include_str!("../../../protocol/offer.json")).unwrap();
        assert_eq!(f["v"], 1);
        assert_eq!(f["kind"], "file");
        assert_eq!(f["sha"].as_str().unwrap().len(), 64);
    }
}
