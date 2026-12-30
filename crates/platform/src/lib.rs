pub fn choose_files() -> Result<Vec<std::path::PathBuf>, String> {
    let paths = rfd::FileDialog::new().pick_files().unwrap_or_default();
    for file_path in &paths {
        bridge_core::validate_local_path(file_path, false)?;
    }
    Ok(paths)
}
pub fn choose_folder() -> Result<Option<std::path::PathBuf>, String> {
    let selected = rfd::FileDialog::new().pick_folder();
    if let Some(ref folder) = selected {
        bridge_core::validate_local_path(folder, true)?;
    }
    Ok(selected)
}
