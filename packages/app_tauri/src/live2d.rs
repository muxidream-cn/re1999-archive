use std::fs;
use std::path::{Component, Path};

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

    let relative = Path::new(&relative_path);
    if relative_path.trim().is_empty() || relative.is_absolute() {
        return Err("Live2D 资源相对路径无效".into());
    }
    if relative
        .components()
        .any(|component| !matches!(component, Component::Normal(_) | Component::CurDir))
    {
        return Err(format!("Live2D 资源路径非法：{relative_path}"));
    }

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
