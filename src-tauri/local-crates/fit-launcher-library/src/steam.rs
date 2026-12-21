use anyhow::{Context, Result, ensure};
use std::collections::BTreeMap;
use std::fs;
use std::io::{ErrorKind, Write};
use std::path::{Path, PathBuf};
use tempfile::NamedTempFile;

const STEAM_ID64_BASE: u64 = 76_561_197_960_265_728;

#[derive(Default)]
struct SteamProfile {
    id: u32,
    most_recent: bool,
    timestamp: u64,
}

fn recent_user(users: &str) -> Result<u32> {
    let mut profiles = Vec::new();
    let mut current = None;
    for line in users.lines() {
        let line = line.trim();
        if line == "}" {
            if let Some(profile) = current.take() {
                profiles.push(profile);
            }
            continue;
        }
        let Some(field) = line.strip_prefix('"') else {
            continue;
        };
        let Some((key, rest)) = field.split_once('"') else {
            continue;
        };
        if rest.trim().is_empty() {
            current = key
                .parse::<u64>()
                .ok()
                .and_then(|value| value.checked_sub(STEAM_ID64_BASE))
                .and_then(|id| u32::try_from(id).ok())
                .filter(|&id| id != 0)
                .map(|id| SteamProfile {
                    id,
                    ..Default::default()
                });
        } else if let Some(profile) = current.as_mut() {
            let value = rest.trim().trim_matches('"');
            if key.eq_ignore_ascii_case("MostRecent") {
                profile.most_recent = value == "1";
            } else if key.eq_ignore_ascii_case("Timestamp") {
                profile.timestamp = value.parse().unwrap_or_default();
            }
        }
    }

    let priority = |p: &SteamProfile| (p.most_recent, p.timestamp);
    profiles.sort_unstable_by_key(priority);
    let selected = profiles
        .pop()
        .context("No valid Steam account found in loginusers.vdf.")?;
    ensure!(
        profiles
            .last()
            .is_none_or(|other| priority(other) != priority(&selected)),
        "Multiple Steam accounts have the same login time. Sign into the intended account before retrying."
    );
    Ok(selected.id)
}

fn shortcuts_path() -> Result<PathBuf> {
    let key = winreg::RegKey::predef(winreg::enums::HKEY_CURRENT_USER)
        .open_subkey(r"Software\Valve\Steam")
        .context("Steam installation not found.")?;
    let root = PathBuf::from(key.get_value::<String, _>("SteamPath")?);
    let users = fs::read_to_string(root.join("config/loginusers.vdf"))
        .context("Could not read Steam accounts. Sign into Steam first.")?;
    let dir = root
        .join("userdata")
        .join(recent_user(&users)?.to_string())
        .join("config");
    ensure!(dir.is_dir(), "Steam profile folder not found.");
    Ok(dir.join("shortcuts.vdf"))
}

type Artwork = BTreeMap<String, String>;

fn edit(operation: impl FnOnce(&Path) -> Result<bool>) -> Result<bool> {
    static LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());
    let _guard = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let mut system = sysinfo::System::new();
    system.refresh_processes_specifics(
        sysinfo::ProcessesToUpdate::All,
        true,
        sysinfo::ProcessRefreshKind::nothing(),
    );
    ensure!(
        !system
            .processes()
            .values()
            .any(|p| p.name().eq_ignore_ascii_case("steam.exe")),
        "Exit Steam from the system tray, then try again."
    );
    operation(&shortcuts_path()?)
}

pub fn shortcut_id(path: &str) -> Result<Option<u32>> {
    let Some(data) = read_optional(&shortcuts_path()?)? else {
        return Ok(None);
    };
    Ok(inspect(&data, path, 0)
        .context("Unrecognized Steam shortcuts file.")?
        .existing
        .map(|entry| entry.id))
}

pub fn remove_shortcut(path: &str, expected: u32) -> Result<bool> {
    edit(|file| remove(file, path, expected))
}

fn remove(file: &Path, path: &str, expected: u32) -> Result<bool> {
    let before = fs::read(file)?;
    let catalog = inspect(&before, path, 0).context("Unrecognized Steam shortcuts file.")?;
    let entry = catalog
        .existing
        .filter(|entry| entry.id == expected)
        .context("Steam shortcut changed. Please refresh and try again.")?;
    let mut after = HEADER.to_vec();
    let remaining = catalog
        .records
        .into_iter()
        .enumerate()
        .filter(|(i, _)| *i != entry.position);
    for (index, (_, record)) in remaining.enumerate() {
        write!(after, "\0{index}\0")?;
        after.extend_from_slice(&before[record]);
    }
    after.extend([8, 8]);
    apply(
        file.parent().context("Missing Steam directory")?,
        &[Change {
            file: file.to_owned(),
            before: Some(before),
            after,
        }],
    )
}

pub fn add_shortcut(
    title: &str,
    path: &str,
    artwork: Artwork,
    expected: Option<u32>,
) -> Result<bool> {
    let exe = Path::new(path);
    ensure!(
        exe.is_absolute() && (expected.is_some() || exe.is_file()) && !path.contains('"'),
        "Choose a valid game executable."
    );
    ensure!(
        !title.trim().is_empty() && !title.contains('\0'),
        "Invalid game name."
    );
    edit(|file| export(file, title, path, &artwork, expected))
}

const HEADER: &[u8] = b"\x00shortcuts\0";

fn string<'a>(input: &mut &'a [u8]) -> Option<&'a [u8]> {
    let end = input.iter().position(|&b| b == 0)?;
    let value = &input[..end];
    *input = &input[end + 1..];
    Some(value)
}

#[derive(Debug)]
struct Existing {
    position: usize,
    id: u32,
    icon: std::ops::Range<usize>,
}

struct Catalog {
    next: u32,
    existing: Option<Existing>,
    records: Vec<std::ops::Range<usize>>,
}

fn inspect(data: &[u8], path: &str, appid: u32) -> Option<Catalog> {
    let mut records = Vec::new();
    let mut input = data.strip_prefix(HEADER)?;
    let mut next = 0;
    let mut existing = None;
    while input != [8, 8] {
        input = input.strip_prefix(&[0])?;
        let index = std::str::from_utf8(string(&mut input)?)
            .ok()?
            .parse::<u32>()
            .ok()?;
        next = next.max(index.checked_add(1)?);
        let start = data.len() - input.len();
        let mut matches = false;
        let mut id = None;
        let mut icon = None;
        let mut depth = 1;
        while depth > 0 {
            let kind = *input.split_off_first()?;
            if kind == 8 {
                depth -= 1;
                continue;
            }
            let key = string(&mut input)?;
            match kind {
                0 => depth += 1,
                1 => {
                    let value = string(&mut input)?;
                    if depth == 1 && key.eq_ignore_ascii_case(b"icon") {
                        let end = data.len() - input.len();
                        icon = Some(end - value.len() - key.len() - 3..end);
                    }
                    if depth == 1 && key.eq_ignore_ascii_case(b"exe") {
                        let exe = String::from_utf8_lossy(value);
                        matches |= exe
                            .trim_matches('"')
                            .replace('/', "\\")
                            .eq_ignore_ascii_case(&path.replace('/', "\\"));
                    }
                }
                2 | 3 | 4 | 6 => {
                    let value = input.split_off(..4)?;
                    if depth == 1 && key.eq_ignore_ascii_case(b"appid") {
                        id = Some(u32::from_le_bytes(value.try_into().ok()?));
                    }
                }
                7 | 10 => {
                    input.split_off(..8)?;
                }
                _ => return None,
            }
        }
        if matches && existing.is_none() {
            let end = data.len() - input.len() - 1;
            existing = Some(Existing {
                position: records.len(),
                id: id?,
                icon: icon.unwrap_or(end..end),
            });
        } else if !matches && id == Some(appid) {
            return None;
        }
        records.push(start..data.len() - input.len());
    }
    Some(Catalog {
        next,
        existing,
        records,
    })
}

const BACKUP_LIMIT: usize = 5;

fn backup(config: &Path, file: &Path, original: Option<&[u8]>) -> Result<()> {
    let dir = config.join("fit-launcher-backups");
    fs::create_dir_all(&dir)?;
    let name = file
        .file_name()
        .and_then(|n| n.to_str())
        .context("Invalid backup filename")?;
    let prefix = format!("{name}-");
    let timestamp = chrono::Utc::now().format("%Y-%m-%d_%H-%M-%S-%9fZ");
    let absent = format!("{name} did not exist before this export.\n");
    let (suffix, bytes) = match original {
        Some(bytes) => (".bak", bytes),
        None => (".absent.bak", absent.as_bytes()),
    };
    let mut tmp = tempfile::Builder::new()
        .prefix(&format!("{prefix}{timestamp}-"))
        .suffix(suffix)
        .tempfile_in(&dir)?;
    tmp.write_all(bytes)?;
    tmp.as_file().sync_all()?;
    ensure!(
        fs::read(tmp.path())? == bytes,
        "Backup verification failed."
    );
    let (_, current) = tmp.keep()?;
    let mut previous = Vec::new();
    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        let path = entry.path();
        let name = entry.file_name();
        let name = name.to_string_lossy();
        if path != current
            && entry.file_type()?.is_file()
            && name
                .strip_prefix(&prefix)
                .and_then(|rest| rest.split_once("Z-"))
                .is_some_and(|(stamp, _)| {
                    chrono::NaiveDateTime::parse_from_str(stamp, "%Y-%m-%d_%H-%M-%S-%9f").is_ok()
                })
            && name.ends_with(".bak")
        {
            previous.push(path);
        }
    }
    previous.sort();
    let excess = previous.len().saturating_sub(BACKUP_LIMIT - 1);
    for old in previous.into_iter().take(excess) {
        fs::remove_file(old)?;
    }
    Ok(())
}

fn read_optional(file: &Path) -> Result<Option<Vec<u8>>> {
    match fs::read(file) {
        Ok(bytes) => Ok(Some(bytes)),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.into()),
    }
}

struct Change {
    file: PathBuf,
    before: Option<Vec<u8>>,
    after: Vec<u8>,
}

fn replace(file: &Path, bytes: &[u8], expected: Option<&[u8]>) -> Result<()> {
    let dir = file.parent().context("Missing Steam directory")?;
    fs::create_dir_all(dir)?;
    let mut tmp = NamedTempFile::new_in(dir)?;
    tmp.write_all(bytes)?;
    tmp.as_file().sync_all()?;
    ensure!(
        read_optional(file)?.as_deref() == expected,
        "Steam files changed during export. Please retry."
    );
    if expected.is_some() {
        tmp.persist(file)?;
    } else {
        tmp.persist_noclobber(file)?;
    }
    Ok(())
}

fn apply(config: &Path, changes: &[Change]) -> Result<bool> {
    for change in changes {
        backup(config, &change.file, change.before.as_deref())
            .context("Could not verify all Steam backups. No Steam files were changed.")?;
    }
    for (i, change) in changes.iter().enumerate() {
        if let Err(error) = replace(&change.file, &change.after, change.before.as_deref()) {
            let mut failed = false;
            for done in changes[..i].iter().rev() {
                failed |= match &done.before {
                    Some(bytes) => replace(&done.file, bytes, Some(&done.after)).is_err(),
                    None => {
                        fs::read(&done.file).ok().as_ref() != Some(&done.after)
                            || fs::remove_file(&done.file).is_err()
                    }
                };
            }
            ensure!(
                !failed,
                "Steam export could not be fully restored. Check {}.",
                config.join("fit-launcher-backups").display()
            );
            return Err(error);
        }
    }
    Ok(!changes.is_empty())
}

fn export(
    file: &Path,
    title: &str,
    path: &str,
    artwork: &Artwork,
    expected: Option<u32>,
) -> Result<bool> {
    let config = file.parent().context("Missing config directory")?;
    let original = read_optional(file)?;
    let mut data = original
        .clone()
        .unwrap_or_else(|| [HEADER, &[8, 8]].concat());
    let exe = format!("\"{path}\"");
    let start = Path::new(path)
        .parent()
        .context("Missing game folder")?
        .display();
    let appid = crc32fast::hash(format!("{exe}{title}").as_bytes()) | 0x80000000;
    let Catalog {
        next: index,
        existing,
        ..
    } = inspect(&data, path, appid)
        .context("Unrecognized Steam shortcuts file. No changes made.")?;
    if let Some(id) = expected {
        ensure!(
            existing.as_ref().is_some_and(|entry| entry.id == id),
            "Steam shortcut changed. Please refresh and try again."
        );
    }
    let appid = existing.as_ref().map_or(appid, |entry| entry.id);
    let mut changes = Vec::new();
    let mut icon = String::new();
    for (slot, suffix) in [
        ("grid", "p"),
        ("hero", "_hero"),
        ("logo", "_logo"),
        ("icon", "_icon"),
    ] {
        let Some(source) = artwork.get(slot) else {
            continue;
        };
        let target = config.join("grid").join(format!("{appid}{suffix}.png"));
        let after = fs::read(source).with_context(|| format!("Cannot read custom {slot}"))?;
        let before = read_optional(&target)?;
        if slot == "icon" {
            icon = target.to_str().context("Invalid icon path")?.to_owned();
        }
        if before.as_ref() != Some(&after) {
            changes.push(Change {
                file: target,
                before,
                after,
            });
        }
    }
    if let Some(entry) = existing {
        if !icon.is_empty() {
            data.splice(entry.icon, format!("\x01icon\0{icon}\0").bytes());
        }
    } else {
        data.truncate(data.len() - 2);
        write!(data, "\0{index}\0\x02appid\0")?;
        data.extend(appid.to_le_bytes());
        write!(
            data,
            "\x01AppName\0{title}\0\x01Exe\0{exe}\0\x01StartDir\0\"{start}\"\0"
        )?;
        write!(data, "\x01icon\0{icon}\0")?;
        for key in [
            "ShortcutPath",
            "LaunchOptions",
            "DevkitGameID",
            "FlatpakAppID",
        ] {
            write!(data, "\x01{key}\0\0")?;
        }
        for key in [
            "IsHidden",
            "AllowDesktopConfig",
            "AllowOverlay",
            "OpenVR",
            "Devkit",
            "DevkitOverrideAppID",
            "LastPlayTime",
        ] {
            write!(data, "\x02{key}\0")?;
            data.extend(
                u32::from(matches!(key, "AllowDesktopConfig" | "AllowOverlay")).to_le_bytes(),
            );
        }
        data.extend(b"\0tags\0\x08\x08\x08\x08");
    }
    if original.as_ref() != Some(&data) {
        changes.push(Change {
            file: file.to_owned(),
            before: original,
            after: data,
        });
    }
    apply(config, &changes)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn save(file: &Path, title: &str, path: &str) -> Result<bool> {
        export(file, title, path, &Artwork::new(), None)
    }

    #[test]
    fn selects_recent_profile() {
        let users = "\"76561197960265729\"\n{\n\"MostRecent\" \"0\"\n}\n\"76561197960265730\"\n{\n\"MostRecent\" \"1\"\n}";
        assert_eq!(recent_user(users).unwrap(), 2);
        assert!(recent_user("\"76561197960265729\"").is_err());
    }

    #[test]
    fn selects_single_profile_without_most_recent() {
        let users = r#""users"
{
    "76561197960265729"
    {
        "AutoLogin" "0"
        "timestamp" "1740000000"
    }
}"#;
        assert_eq!(recent_user(users).unwrap(), 1);
        assert_eq!(recent_user(&users.replace("1740000000", "")).unwrap(), 1);
    }

    #[test]
    fn falls_back_to_unique_latest_login() {
        let users = r#""76561197960265729"
{
    "timestamp" "200"
}
"76561197960265730"
{
    "Timestamp" "100"
}"#;
        assert_eq!(recent_user(users).unwrap(), 1);
        assert!(recent_user(&users.replace("100", "200")).is_err());
        let marked = users.replace("\"Timestamp\"", "\"MostRecent\" \"1\"\n\"Timestamp\"");
        assert_eq!(recent_user(&marked).unwrap(), 2);
    }

    #[test]
    fn preserves_shortcuts_and_skips_duplicates() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let file = dir.path().join("shortcuts.vdf");
        assert!(save(&file, "Café", r"C:\My Games\one.exe")?);
        let first = fs::read(&file)?;
        assert!(!save(&file, "New title", "c:/my games/ONE.exe")?);
        assert_eq!(first, fs::read(&file)?);
        assert!(save(&file, "Two", r"C:\two.exe")?);
        let both = fs::read(&file)?;
        assert!(both.starts_with(&first[..first.len() - 2]));
        let Catalog { next, existing, .. } = inspect(&both, r"C:\two.exe", 0).unwrap();
        assert_eq!(next, 2);
        assert!(existing.is_some());
        Ok(())
    }

    #[test]
    fn backup_failure_blocks_creation_and_replacement() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let file = dir.path().join("shortcuts.vdf");
        fs::write(dir.path().join("fit-launcher-backups"), b"blocked")?;
        assert!(save(&file, "Test", r"C:\test.exe").is_err());
        assert!(!file.exists());
        let empty = [HEADER, &[8, 8]].concat();
        fs::write(&file, &empty)?;
        assert!(save(&file, "Test", r"C:\test.exe").is_err());
        assert_eq!(fs::read(file)?, empty);
        Ok(())
    }

    #[test]
    fn keeps_each_previous_version() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let file = dir.path().join("shortcuts.vdf");
        let mut versions = Vec::new();
        for title in ["One", "Two", "Three"] {
            assert!(save(&file, title, &format!(r"C:\{title}.exe"))?);
            versions.push(fs::read(&file)?);
        }
        let mut backups = Vec::new();
        for entry in fs::read_dir(dir.path().join("fit-launcher-backups"))? {
            backups.push(fs::read(entry?.path())?);
        }
        assert_eq!(backups.len(), 3);
        assert!(backups.contains(&versions[0]));
        assert!(backups.contains(&versions[1]));
        assert!(
            backups
                .iter()
                .any(|b| b.starts_with(b"shortcuts.vdf did not exist"))
        );
        Ok(())
    }

    #[test]
    fn leaves_truncated_files_untouched() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let file = dir.path().join("shortcuts.vdf");
        let bad = b"\0shortcuts\0\x000\0\x02appid\0\x08\x08";
        fs::write(&file, bad)?;
        assert!(save(&file, "Test", r"C:\test.exe").is_err());
        assert_eq!(fs::read(file)?, bad);
        Ok(())
    }

    #[test]
    fn rotates_only_dated_backups_of_the_same_file() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let root = dir.path();
        let file = root.join("shortcuts.vdf");
        backup(root, &root.join("1p.png"), Some(b"art"))?;
        let backups = root.join("fit-launcher-backups");
        fs::write(backups.join("shortcuts.vdf-manual.bak"), b"manual")?;
        for version in 0..7 {
            backup(root, &file, Some(&[version]))?;
            std::thread::sleep(std::time::Duration::from_millis(2));
        }
        let mut files = fs::read_dir(backups)?
            .map(|e| fs::read(e?.path()))
            .collect::<std::io::Result<Vec<_>>>()?;
        files.sort();
        assert_eq!(
            files,
            vec![
                vec![2],
                vec![3],
                vec![4],
                vec![5],
                vec![6],
                b"art".to_vec(),
                b"manual".to_vec()
            ]
        );
        Ok(())
    }

    #[test]
    fn refreshes_artwork_with_existing_id_and_backs_up_old_images() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let root = dir.path();
        let file = root.join("shortcuts.vdf");
        let exe = r"C:\Games\game.exe";
        save(&file, "Original", exe)?;
        let id = inspect(&fs::read(&file)?, exe, 0)
            .unwrap()
            .existing
            .unwrap()
            .id;
        let mut art = Artwork::new();
        let slots = [
            ("grid", "p"),
            ("hero", "_hero"),
            ("logo", "_logo"),
            ("icon", "_icon"),
        ];
        for (slot, _) in slots {
            let source = root.join(format!("{slot}.png"));
            fs::write(&source, slot)?;
            art.insert(slot.into(), source.display().to_string());
        }
        assert!(export(&file, "Renamed", exe, &art, Some(id))?);
        assert!(!export(&file, "Renamed", exe, &art, Some(id))?);
        let data = fs::read(&file)?;
        let Catalog {
            next: count,
            existing: entry,
            ..
        } = inspect(&data, exe, 0).unwrap();
        assert_eq!(count, 1);
        for (slot, suffix) in slots {
            let target = root.join("grid").join(format!("{id}{suffix}.png"));
            assert_eq!(fs::read(&target)?, slot.as_bytes());
            if slot == "icon" {
                assert_eq!(
                    &data[entry.as_ref().unwrap().icon.clone()],
                    format!("\x01icon\0{}\0", target.display()).as_bytes()
                );
            }
            fs::write(root.join(format!("{slot}.png")), "updated")?;
        }
        assert!(export(&file, "Renamed", exe, &art, Some(id))?);
        for (slot, suffix) in slots {
            let prefix = format!("{id}{suffix}.png-");
            assert!(
                fs::read_dir(root.join("fit-launcher-backups"))?
                    .flatten()
                    .any(|e| e.file_name().to_string_lossy().starts_with(&prefix)
                        && fs::read(e.path()).unwrap() == slot.as_bytes())
            );
        }
        Ok(())
    }

    #[test]
    fn restores_artwork_after_late_conflict() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let root = dir.path();
        let art = root.join("1p.png");
        let file = root.join("shortcuts.vdf");
        fs::write(&art, b"old")?;
        fs::write(&file, b"external edit")?;
        let changes = [
            Change {
                file: art.clone(),
                before: Some(b"old".to_vec()),
                after: b"new".to_vec(),
            },
            Change {
                file: file.clone(),
                before: None,
                after: b"new".to_vec(),
            },
        ];
        assert!(apply(root, &changes).is_err());
        assert_eq!(fs::read(art)?, b"old");
        assert_eq!(fs::read(file)?, b"external edit");
        Ok(())
    }

    #[test]
    fn removal_backs_up_and_reindexes_remaining_shortcuts() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let file = dir.path().join("shortcuts.vdf");
        for name in ["one", "two", "three"] {
            save(&file, name, &format!(r"C:\{name}.exe"))?;
        }
        let before = fs::read(&file)?;
        let path = "c:/TWO.exe";
        let id = inspect(&before, path, 0).unwrap().existing.unwrap().id;
        assert!(remove(&file, path, id)?);
        let after = fs::read(&file)?;
        let catalog = inspect(&after, path, 0).unwrap();
        assert!(catalog.existing.is_none());
        assert_eq!(catalog.next, 2);
        for name in ["one", "three"] {
            let other = format!(r"C:\{name}.exe");
            assert!(inspect(&after, &other, 0).unwrap().existing.is_some());
        }
        assert!(
            fs::read_dir(dir.path().join("fit-launcher-backups"))?
                .flatten()
                .any(|e| fs::read(e.path()).unwrap() == before)
        );
        assert!(export(&file, "two", path, &Artwork::new(), Some(id)).is_err());
        assert_eq!(fs::read(file)?, after);
        Ok(())
    }

    #[test]
    fn blocked_backups_prevent_removal_and_artwork_updates() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let root = dir.path();
        let file = root.join("shortcuts.vdf");
        let path = r"C:\game.exe";
        save(&file, "Game", path)?;
        let before = fs::read(&file)?;
        let id = inspect(&before, path, 0).unwrap().existing.unwrap().id;
        assert!(remove(&file, path, id - 1).is_err());
        let backups = root.join("fit-launcher-backups");
        fs::rename(&backups, root.join("previous"))?;
        fs::write(backups, b"blocked")?;
        let source = root.join("hero.png");
        fs::write(&source, b"art")?;
        let art = Artwork::from([("hero".into(), source.display().to_string())]);
        assert!(export(&file, "Game", path, &art, Some(id)).is_err());
        assert!(remove(&file, path, id).is_err());
        assert_eq!(fs::read(file)?, before);
        assert!(!root.join("grid").exists());
        Ok(())
    }
}
