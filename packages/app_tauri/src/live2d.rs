use std::fs;
use std::path::{Component, Path, PathBuf};

use tauri::ipc::Response;
use tauri::Manager;

/// 获取程序默认的 Live2D 资源目录：设置目录下的 live2d 子文件夹，不存在时自动创建
#[tauri::command]
pub fn get_live2d_default_resource_path(app: tauri::AppHandle) -> Result<String, String> {
    let settings_dir = app
        .path()
        .app_config_dir()
        .map_err(|error| format!("获取程序设置目录失败：{error}"))?;
    let resource_dir = settings_dir.join("live2d");
    fs::create_dir_all(&resource_dir)
        .map_err(|error| format!("创建默认 Live2D 资源目录失败：{error}"))?;
    Ok(resource_dir.to_string_lossy().into_owned())
}

/// 列出 Live2D 模型相对目录：兼容旧 `<role>/<role>.model3.json` 与新 `<repo>/<role>/<role>.model3.json`
#[tauri::command]
pub fn list_live2d_models(root: String) -> Result<Vec<String>, String> {
    let root = root.trim();
    if root.is_empty() {
        return Err("请先在设置中配置 Live2D 资源文件夹路径".into());
    }
    let root_path = Path::new(root);
    if !root_path.exists() {
        return Err(format!("Live2D 资源目录不存在：{root}"));
    }
    if !root_path.is_dir() {
        return Err(format!("Live2D 资源路径不是文件夹：{root}"));
    }

    let entries =
        fs::read_dir(root_path).map_err(|error| format!("读取 Live2D 资源目录失败：{error}"))?;
    let mut models = Vec::new();
    for entry in entries.flatten() {
        let file_type = match entry.file_type() {
            Ok(file_type) => file_type,
            Err(_) => continue,
        };
        if !file_type.is_dir() {
            continue;
        }
        let name = entry.file_name().to_string_lossy().into_owned();
        if name.starts_with('.') {
            continue;
        }
        let directory = entry.path();
        if directory.join(format!("{name}.model3.json")).is_file() {
            models.push(name);
            continue;
        }
        let sub_entries = match fs::read_dir(&directory) {
            Ok(entries) => entries,
            Err(_) => continue,
        };
        for sub_entry in sub_entries.flatten() {
            let sub_type = match sub_entry.file_type() {
                Ok(file_type) => file_type,
                Err(_) => continue,
            };
            if !sub_type.is_dir() {
                continue;
            }
            let model_name = sub_entry.file_name().to_string_lossy().into_owned();
            if model_name.starts_with('.') {
                continue;
            }
            if sub_entry
                .path()
                .join(format!("{model_name}.model3.json"))
                .is_file()
            {
                models.push(format!("{name}/{model_name}"));
            }
        }
    }
    models.sort();
    Ok(models)
}

/// 在系统文件管理器中打开 Live2D 资源文件夹
#[tauri::command]
pub fn open_live2d_resource_folder(app: tauri::AppHandle, root: String) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    let root = root.trim();
    if root.is_empty() {
        return Err("请先在设置中配置 Live2D 资源文件夹路径".into());
    }
    let root_path = Path::new(root);
    if !root_path.is_dir() {
        return Err(format!("Live2D 资源目录不存在或不是文件夹：{root}"));
    }
    let canonical_root = fs::canonicalize(root_path)
        .map_err(|error| format!("解析 Live2D 资源目录失败：{error}"))?;
    app.opener()
        .open_path(canonical_root.to_string_lossy().into_owned(), None::<&str>)
        .map_err(|error| format!("打开 Live2D 资源文件夹失败：{error}"))
}

/// 删除资源根目录下已下载的 Live2D 模型目录（仅删除模型自身文件夹）
#[tauri::command]
pub fn delete_live2d_model(
    app: tauri::AppHandle,
    root: String,
    model_path: String,
) -> Result<(), String> {
    let root = root.trim();
    if root.is_empty() {
        return Err("请先在设置中配置 Live2D 资源文件夹路径".into());
    }
    let root_path = Path::new(root);
    if !root_path.is_dir() {
        return Err(format!("Live2D 资源目录不存在或不是文件夹：{root}"));
    }

    let relative = validate_relative_path(model_path.trim())?;
    if relative
        .components()
        .any(|component| !matches!(component, Component::Normal(_)))
    {
        return Err(format!("Live2D 模型路径非法：{model_path}"));
    }
    let model_name = relative
        .file_name()
        .and_then(|name| name.to_str())
        .ok_or_else(|| format!("Live2D 模型路径非法：{model_path}"))?
        .to_string();

    let canonical_root = fs::canonicalize(root_path)
        .map_err(|error| format!("解析 Live2D 资源目录失败：{error}"))?;
    let canonical_target = fs::canonicalize(root_path.join(&relative))
        .map_err(|error| format!("Live2D 模型目录不存在（{model_path}）：{error}"))?;
    if !canonical_target.starts_with(&canonical_root) || canonical_target == canonical_root {
        return Err(format!("Live2D 模型路径越界：{model_path}"));
    }
    if !canonical_target.is_dir() {
        return Err(format!("Live2D 模型路径不是目录：{model_path}"));
    }
    if !canonical_target
        .join(format!("{model_name}.model3.json"))
        .is_file()
    {
        return Err(format!(
            "未找到模型配置文件：{model_path}/{model_name}.model3.json"
        ));
    }

    #[cfg(target_os = "windows")]
    if let Some(session) = crate::live2d_pet::get_live2d_pet_session(app) {
        let session_root = fs::canonicalize(session.root.trim())
            .unwrap_or_else(|_| PathBuf::from(session.root.trim()));
        if session_root == canonical_root {
            let session_model =
                validate_relative_path(session.model_path.trim()).unwrap_or_default();
            if !session_model.as_os_str().is_empty()
                && (relative == session_model || relative.starts_with(&session_model))
            {
                return Err("该模型正在作为桌宠使用，请先退出桌宠后再删除".into());
            }
        }
    }
    #[cfg(not(target_os = "windows"))]
    let _ = app;

    fs::remove_dir_all(&canonical_target)
        .map_err(|error| format!("删除 Live2D 模型失败（{model_path}）：{error}"))
}

/// 校验相对路径并拒绝空路径、绝对路径与包含非正常组件的路径
fn validate_relative_path(relative_path: &str) -> Result<PathBuf, String> {
    let relative = Path::new(relative_path);
    if relative_path.trim().is_empty() || relative.is_absolute() {
        return Err("Live2D 资源相对路径无效".into());
    }
    if relative
        .components()
        .any(|component| !matches!(component, Component::Normal(_) | Component::CurDir))
    {
        return Err(format!("Live2D 资源路径非法：{relative_path}"));
    }
    Ok(relative.to_path_buf())
}

/// 解析并校验 Live2D 模型目录，确认模型配置文件存在
#[allow(dead_code)]
pub(crate) fn resolve_live2d_model_dir(root: &str, model_path: &str) -> Result<PathBuf, String> {
    let root = root.trim();
    if root.is_empty() {
        return Err("请先在设置中配置 Live2D 资源文件夹路径".into());
    }
    let root_path = Path::new(root);
    if !root_path.is_dir() {
        return Err(format!("Live2D 资源目录不存在或不是文件夹：{root}"));
    }

    let relative = validate_relative_path(model_path.trim())?;
    if relative
        .components()
        .any(|component| !matches!(component, Component::Normal(_)))
    {
        return Err(format!("Live2D 模型路径非法：{model_path}"));
    }
    let model_name = relative
        .file_name()
        .and_then(|name| name.to_str())
        .ok_or_else(|| format!("Live2D 模型路径非法：{model_path}"))?
        .to_string();

    let canonical_root = fs::canonicalize(root_path)
        .map_err(|error| format!("解析 Live2D 资源目录失败：{error}"))?;
    let canonical_model_dir = fs::canonicalize(root_path.join(&relative))
        .map_err(|error| format!("Live2D 模型目录不存在（{model_path}）：{error}"))?;
    if !canonical_model_dir.starts_with(&canonical_root) {
        return Err(format!("Live2D 模型路径越界：{model_path}"));
    }
    if !canonical_model_dir.is_dir() {
        return Err(format!("Live2D 模型路径不是目录：{model_path}"));
    }
    if !canonical_model_dir
        .join(format!("{model_name}.model3.json"))
        .is_file()
    {
        return Err(format!(
            "未找到模型配置文件：{model_path}/{model_name}.model3.json"
        ));
    }
    Ok(canonical_model_dir)
}

/// 读取 Live2D 资源根目录下的相对路径文件，返回原始字节
#[tauri::command]
pub fn read_live2d_file(root: String, relative_path: String) -> Result<Response, String> {
    let root = root.trim();
    if root.is_empty() {
        return Err("请先在设置中配置 Live2D 资源文件夹路径".into());
    }
    let root_path = Path::new(root);
    if !root_path.is_dir() {
        return Err(format!("Live2D 资源目录不存在或不是文件夹：{root}"));
    }

    let relative = validate_relative_path(&relative_path)?;

    let canonical_root = fs::canonicalize(root_path)
        .map_err(|error| format!("解析 Live2D 资源目录失败：{error}"))?;
    let canonical_target = fs::canonicalize(root_path.join(relative))
        .map_err(|error| format!("读取 Live2D 资源失败（{relative_path}）：{error}"))?;
    if !canonical_target.starts_with(&canonical_root) {
        return Err(format!("Live2D 资源路径越界：{relative_path}"));
    }
    if !canonical_target.is_file() {
        return Err(format!("Live2D 资源不是文件：{relative_path}"));
    }

    let bytes = fs::read(&canonical_target)
        .map_err(|error| format!("读取 Live2D 资源失败（{relative_path}）：{error}"))?;
    Ok(Response::new(bytes))
}
