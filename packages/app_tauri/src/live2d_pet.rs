use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::webview::WebviewWindowBuilder;
use tauri::{Emitter, LogicalPosition, LogicalSize, Manager, WebviewUrl, WindowEvent};

use crate::live2d::resolve_live2d_model_dir;

/// 桌宠窗口标签，需与 capabilities/pet.json 中的 windows 配置保持一致
pub const PET_WINDOW_LABEL: &str = "live2d-pet";
/// 桌宠配置文件名（存放在模型自身目录内）
const PET_CONFIG_FILE: &str = "pet.json";
/// 桌宠会话变更事件
pub(crate) const PET_SESSION_EVENT: &str = "live2d-pet-session";
/// 窗口移动/尺寸变化后的防抖写入间隔
const PET_CONFIG_DEBOUNCE_MS: u64 = 300;
const PET_DEFAULT_WIDTH: f64 = 360.0;
const PET_DEFAULT_HEIGHT: f64 = 480.0;
const PET_MIN_SCALE: f64 = 0.5;
const PET_MAX_SCALE: f64 = 10.0;
const PET_MIN_WIDTH: f64 = 160.0;
/// 最大窗口尺寸按最大缩放倍数取值，避免读取配置时裁掉放大后的窗口尺寸
const PET_MAX_WIDTH: f64 = PET_DEFAULT_WIDTH * PET_MAX_SCALE;
const PET_MIN_HEIGHT: f64 = 200.0;
const PET_MAX_HEIGHT: f64 = PET_DEFAULT_HEIGHT * PET_MAX_SCALE;
const PET_DEFAULT_MARGIN: f64 = 24.0;
const PET_VISIBLE_OVERLAP: f64 = 32.0;

fn default_pet_scale() -> f64 {
    1.0
}

/// 桌宠窗口持久化配置（存放于模型目录 pet.json）
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Live2DPetConfig {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    #[serde(default = "default_pet_scale")]
    pub scale: f64,
    #[serde(default)]
    pub locked: bool,
    /// 鼠标追踪开关：开启后桌宠视线与头部跟随鼠标移动
    #[serde(default)]
    pub mouse_follow: bool,
}

/// 桌宠会话状态（主窗口与桌宠窗口共享）
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Live2DPetSession {
    pub root: String,
    pub model_path: String,
    pub always_on_top: bool,
    pub scale: f64,
    pub locked: bool,
    pub click_through: bool,
    pub mouse_follow: bool,
}

struct Live2DPetRuntime {
    root: String,
    model_path: String,
    config_path: PathBuf,
    always_on_top: bool,
    click_through: bool,
    config: Live2DPetConfig,
    write_seq: u64,
}

impl Live2DPetRuntime {
    fn to_session(&self) -> Live2DPetSession {
        Live2DPetSession {
            root: self.root.clone(),
            model_path: self.model_path.clone(),
            always_on_top: self.always_on_top,
            scale: self.config.scale,
            locked: self.config.locked,
            click_through: self.click_through,
            mouse_follow: self.config.mouse_follow,
        }
    }
}

/// 桌宠窗口会话管理器：维护唯一桌宠窗口的会话与配置快照
#[derive(Default)]
pub struct Live2DPetManager {
    session: Mutex<Option<Live2DPetRuntime>>,
}

impl Live2DPetManager {
    pub fn new() -> Self {
        Self::default()
    }

    /// 替换当前会话并重置写入序列号
    fn replace_session(&self, mut runtime: Live2DPetRuntime) {
        runtime.write_seq = 0;
        if let Ok(mut guard) = self.session.lock() {
            *guard = Some(runtime);
        }
    }

    /// 读取当前会话快照
    fn session(&self) -> Option<Live2DPetSession> {
        let guard = self.session.lock().ok()?;
        guard.as_ref().map(Live2DPetRuntime::to_session)
    }

    /// 更新配置快照并返回本次写入序列号
    fn update_config(&self, mutate: impl FnOnce(&mut Live2DPetConfig)) -> Option<u64> {
        let mut guard = self.session.lock().ok()?;
        let runtime = guard.as_mut()?;
        mutate(&mut runtime.config);
        runtime.write_seq = runtime.write_seq.wrapping_add(1);
        Some(runtime.write_seq)
    }

    /// 更新会话配置并返回最新配置快照与会话
    fn update_runtime(
        &self,
        mutate: impl FnOnce(&mut Live2DPetRuntime),
    ) -> Option<(PathBuf, Live2DPetConfig, Live2DPetSession)> {
        let mut guard = self.session.lock().ok()?;
        let runtime = guard.as_mut()?;
        mutate(runtime);
        runtime.write_seq = runtime.write_seq.wrapping_add(1);
        Some((
            runtime.config_path.clone(),
            runtime.config.clone(),
            runtime.to_session(),
        ))
    }

    /// 仅当序列号仍为最新时取出待写入配置
    fn take_config_if_latest(&self, seq: u64) -> Option<(PathBuf, Live2DPetConfig)> {
        let guard = self.session.lock().ok()?;
        let runtime = guard.as_ref()?;
        if runtime.write_seq != seq {
            return None;
        }
        Some((runtime.config_path.clone(), runtime.config.clone()))
    }

    /// 更新置顶状态并返回最新会话
    fn set_always_on_top(&self, always_on_top: bool) -> Option<Live2DPetSession> {
        let mut guard = self.session.lock().ok()?;
        let runtime = guard.as_mut()?;
        runtime.always_on_top = always_on_top;
        Some(runtime.to_session())
    }

    /// 更新鼠标穿透状态并返回最新会话
    fn set_click_through(&self, click_through: bool) -> Option<Live2DPetSession> {
        let mut guard = self.session.lock().ok()?;
        let runtime = guard.as_mut()?;
        runtime.click_through = click_through;
        Some(runtime.to_session())
    }

    /// 取出最终配置并清空会话（窗口关闭时使用）
    fn flush_and_clear(&self) -> Option<(PathBuf, Live2DPetConfig)> {
        let mut guard = self.session.lock().ok()?;
        let runtime = guard.take()?;
        Some((runtime.config_path, runtime.config))
    }
}

/// 计算主屏右下角的默认桌宠位置与尺寸
fn default_pet_config(app: &tauri::AppHandle) -> Live2DPetConfig {
    let (x, y) = app
        .primary_monitor()
        .ok()
        .flatten()
        .map(|monitor| {
            let scale = monitor.scale_factor();
            let monitor_x = monitor.position().x as f64 / scale;
            let monitor_y = monitor.position().y as f64 / scale;
            let monitor_width = monitor.size().width as f64 / scale;
            let monitor_height = monitor.size().height as f64 / scale;
            (
                monitor_x + monitor_width - PET_DEFAULT_WIDTH - PET_DEFAULT_MARGIN,
                monitor_y + monitor_height - PET_DEFAULT_HEIGHT - PET_DEFAULT_MARGIN,
            )
        })
        .unwrap_or((120.0, 120.0));
    Live2DPetConfig {
        x,
        y,
        width: PET_DEFAULT_WIDTH,
        height: PET_DEFAULT_HEIGHT,
        scale: default_pet_scale(),
        locked: false,
        mouse_follow: false,
    }
}

/// 校正读取到的配置：限制尺寸、非法数值回退、越界位置回到默认位置
fn sanitize_pet_config(app: &tauri::AppHandle, raw: Option<Live2DPetConfig>) -> Live2DPetConfig {
    let defaults = default_pet_config(app);
    let Some(mut config) = raw else {
        return defaults;
    };
    config.width = if config.width.is_finite() {
        config.width.clamp(PET_MIN_WIDTH, PET_MAX_WIDTH)
    } else {
        defaults.width
    };
    config.height = if config.height.is_finite() {
        config.height.clamp(PET_MIN_HEIGHT, PET_MAX_HEIGHT)
    } else {
        defaults.height
    };
    if !config.x.is_finite() || !config.y.is_finite() {
        config.x = defaults.x;
        config.y = defaults.y;
    }
    config.scale = if config.scale.is_finite() {
        config.scale.clamp(PET_MIN_SCALE, PET_MAX_SCALE)
    } else {
        defaults.scale
    };

    let monitors = app.available_monitors().unwrap_or_default();
    if !monitors.is_empty() {
        let visible = monitors.iter().any(|monitor| {
            let scale = monitor.scale_factor();
            let monitor_x = monitor.position().x as f64 / scale;
            let monitor_y = monitor.position().y as f64 / scale;
            let monitor_width = monitor.size().width as f64 / scale;
            let monitor_height = monitor.size().height as f64 / scale;
            let overlap_x =
                (config.x + config.width).min(monitor_x + monitor_width) - config.x.max(monitor_x);
            let overlap_y = (config.y + config.height).min(monitor_y + monitor_height)
                - config.y.max(monitor_y);
            overlap_x >= PET_VISIBLE_OVERLAP && overlap_y >= PET_VISIBLE_OVERLAP
        });
        if !visible {
            config.x = defaults.x;
            config.y = defaults.y;
        }
    }
    config
}

/// 读取模型目录下的 pet.json，缺失或非法时返回 None
fn read_pet_config(path: &Path) -> Option<Live2DPetConfig> {
    let text = match fs::read_to_string(path) {
        Ok(text) => text,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return None,
        Err(error) => {
            log::warn!("读取 Live2D 桌宠配置失败（{}）：{error}", path.display());
            return None;
        }
    };
    match serde_json::from_str::<Live2DPetConfig>(&text) {
        Ok(config) => Some(config),
        Err(error) => {
            log::warn!("解析 Live2D 桌宠配置失败（{}）：{error}", path.display());
            None
        }
    }
}

/// 写入 pet.json：优先临时文件替换，失败时退化为直接写入
fn write_pet_config(path: &Path, config: &Live2DPetConfig) {
    let payload = match serde_json::to_vec_pretty(config) {
        Ok(bytes) => bytes,
        Err(error) => {
            log::warn!("序列化 Live2D 桌宠配置失败（{}）：{error}", path.display());
            return;
        }
    };
    let temp_path = path.with_extension("json.tmp");
    let result = fs::write(&temp_path, &payload).and_then(|_| fs::rename(&temp_path, path));
    if let Err(error) = result {
        let _ = fs::remove_file(&temp_path);
        if let Err(fallback) = fs::write(path, &payload) {
            log::warn!(
                "写入 Live2D 桌宠配置失败（{}）：{error}；直接写入也失败：{fallback}",
                path.display()
            );
        } else {
            log::warn!(
                "原子写入 Live2D 桌宠配置失败（{}）：{error}，已直接写入",
                path.display()
            );
        }
    }
}

/// 取消失效的防抖任务，把最新配置写入模型目录
fn schedule_pet_config_save(app: &tauri::AppHandle, seq: u64) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_millis(PET_CONFIG_DEBOUNCE_MS)).await;
        let saved = {
            let manager = app.state::<Live2DPetManager>();
            manager.take_config_if_latest(seq)
        };
        if let Some((path, config)) = saved {
            write_pet_config(&path, &config);
        }
    });
}

/// 立即保存当前配置并清空会话
fn flush_session_config(app: &tauri::AppHandle) {
    let saved = {
        let manager = app.state::<Live2DPetManager>();
        manager.flush_and_clear()
    };
    if let Some((path, config)) = saved {
        write_pet_config(&path, &config);
        // 通知主窗口与桌宠视图当前会话已结束
        let _ = app.emit(PET_SESSION_EVENT, Option::<Live2DPetSession>::None);
    }
}

/// 处理桌宠窗口事件：移动/缩放更新快照并防抖写入，关闭时同步保存并清空会话
fn handle_pet_window_event(
    app: &tauri::AppHandle,
    window: &tauri::WebviewWindow,
    event: &WindowEvent,
) {
    match event {
        WindowEvent::Moved(position) => {
            let scale = window.scale_factor().unwrap_or(1.0);
            let seq = {
                let manager = app.state::<Live2DPetManager>();
                manager.update_config(|config| {
                    config.x = position.x as f64 / scale;
                    config.y = position.y as f64 / scale;
                })
            };
            if let Some(seq) = seq {
                schedule_pet_config_save(app, seq);
            }
        }
        WindowEvent::Resized(size) => {
            let scale = window.scale_factor().unwrap_or(1.0);
            let seq = {
                let manager = app.state::<Live2DPetManager>();
                manager.update_config(|config| {
                    config.width = size.width as f64 / scale;
                    config.height = size.height as f64 / scale;
                })
            };
            if let Some(seq) = seq {
                schedule_pet_config_save(app, seq);
            }
        }
        WindowEvent::CloseRequested { .. } | WindowEvent::Destroyed => {
            flush_session_config(app);
        }
        _ => {}
    }
}

/// 打开或更新桌宠窗口
#[tauri::command]
pub async fn open_live2d_pet(
    app: tauri::AppHandle,
    root: String,
    model_path: String,
) -> Result<Live2DPetSession, String> {
    let model_dir = resolve_live2d_model_dir(&root, &model_path)?;
    let config_path = model_dir.join(PET_CONFIG_FILE);
    let config = sanitize_pet_config(&app, read_pet_config(&config_path));
    let root = root.trim().to_string();
    let model_path = model_path.trim().replace('\\', "/");
    crate::app_tray::remember_pet_model(&app, &model_path);

    if let Some(window) = app.get_webview_window(PET_WINDOW_LABEL) {
        let always_on_top = window.is_always_on_top().unwrap_or(true);
        // 从主界面再次设为桌宠时恢复鼠标交互，避免停留在穿透状态无法操作
        if let Err(error) = window.set_ignore_cursor_events(false) {
            log::warn!("恢复桌宠窗口鼠标交互失败：{error}");
        }
        let session = Live2DPetSession {
            root: root.clone(),
            model_path: model_path.clone(),
            always_on_top,
            scale: config.scale,
            locked: config.locked,
            click_through: false,
            mouse_follow: config.mouse_follow,
        };
        {
            let manager = app.state::<Live2DPetManager>();
            manager.replace_session(Live2DPetRuntime {
                root,
                model_path,
                config_path: config_path.clone(),
                always_on_top,
                click_through: false,
                config: config.clone(),
                write_seq: 0,
            });
        }
        write_pet_config(&config_path, &config);

        if window.is_minimized().unwrap_or(false) {
            let _ = window.unminimize();
        }
        if let Err(error) = window.set_size(LogicalSize::new(config.width, config.height)) {
            log::warn!("设置桌宠窗口尺寸失败：{error}");
        }
        if let Err(error) = window.set_position(LogicalPosition::new(config.x, config.y)) {
            log::warn!("设置桌宠窗口位置失败：{error}");
        }
        if let Err(error) = window.show() {
            log::warn!("显示桌宠窗口失败：{error}");
        }
        if let Err(error) = window.set_focus() {
            log::warn!("聚焦桌宠窗口失败：{error}");
        }
        let _ = app.emit(PET_SESSION_EVENT, &session);
        return Ok(session);
    }

    let window =
        WebviewWindowBuilder::new(&app, PET_WINDOW_LABEL, WebviewUrl::App("index.html".into()))
            .title("Live2D 桌宠")
            .inner_size(config.width, config.height)
            .position(config.x, config.y)
            .decorations(false)
            .transparent(true)
            .always_on_top(true)
            .skip_taskbar(true)
            .shadow(false)
            .resizable(false)
            .visible(false)
            .build()
            .map_err(|error| format!("创建桌宠窗口失败：{error}"))?;

    let session = Live2DPetSession {
        root: root.clone(),
        model_path: model_path.clone(),
        always_on_top: true,
        scale: config.scale,
        locked: config.locked,
        click_through: false,
        mouse_follow: config.mouse_follow,
    };
    {
        let manager = app.state::<Live2DPetManager>();
        manager.replace_session(Live2DPetRuntime {
            root,
            model_path,
            config_path: config_path.clone(),
            always_on_top: true,
            click_through: false,
            config: config.clone(),
            write_seq: 0,
        });
    }

    #[cfg(target_os = "windows")]
    crate::disable_native_context_menu(&window);

    let app_for_events = app.clone();
    let window_for_events = window.clone();
    window.on_window_event(move |event| {
        handle_pet_window_event(&app_for_events, &window_for_events, event);
    });

    write_pet_config(&config_path, &config);
    window
        .show()
        .map_err(|error| format!("显示桌宠窗口失败：{error}"))?;
    if let Err(error) = window.set_focus() {
        log::warn!("聚焦桌宠窗口失败：{error}");
    }
    let _ = app.emit(PET_SESSION_EVENT, &session);
    Ok(session)
}

/// 读取当前桌宠会话
#[tauri::command]
pub fn get_live2d_pet_session(app: tauri::AppHandle) -> Option<Live2DPetSession> {
    let manager = app.state::<Live2DPetManager>();
    manager.session()
}

/// 设置桌宠窗口是否始终置顶
#[tauri::command]
pub fn set_live2d_pet_always_on_top(
    app: tauri::AppHandle,
    always_on_top: bool,
) -> Result<(), String> {
    let window = app
        .get_webview_window(PET_WINDOW_LABEL)
        .ok_or_else(|| "桌宠窗口尚未打开".to_string())?;
    window
        .set_always_on_top(always_on_top)
        .map_err(|error| format!("设置桌宠窗口置顶状态失败：{error}"))?;
    let session = {
        let manager = app.state::<Live2DPetManager>();
        manager.set_always_on_top(always_on_top)
    }
    .ok_or_else(|| "桌宠会话不存在".to_string())?;
    let _ = app.emit(PET_SESSION_EVENT, &session);
    Ok(())
}

/// 设置桌宠窗口缩放比例（以默认尺寸为 100%，围绕窗口中心缩放）
#[tauri::command]
pub fn set_live2d_pet_scale(app: tauri::AppHandle, scale: f64) -> Result<(), String> {
    if !scale.is_finite() {
        return Err("桌宠缩放比例无效".into());
    }
    let scale = scale.clamp(PET_MIN_SCALE, PET_MAX_SCALE);
    let window = app
        .get_webview_window(PET_WINDOW_LABEL)
        .ok_or_else(|| "桌宠窗口尚未打开".to_string())?;
    let updated = {
        let manager = app.state::<Live2DPetManager>();
        manager.update_runtime(|runtime| {
            let width = PET_DEFAULT_WIDTH * scale;
            let height = PET_DEFAULT_HEIGHT * scale;
            let center_x = runtime.config.x + runtime.config.width / 2.0;
            let center_y = runtime.config.y + runtime.config.height / 2.0;
            runtime.config.scale = scale;
            runtime.config.width = width;
            runtime.config.height = height;
            runtime.config.x = center_x - width / 2.0;
            runtime.config.y = center_y - height / 2.0;
        })
    };
    let Some((config_path, config, session)) = updated else {
        return Err("桌宠会话不存在".to_string());
    };
    window
        .set_size(LogicalSize::new(config.width, config.height))
        .map_err(|error| format!("调整桌宠窗口尺寸失败：{error}"))?;
    window
        .set_position(LogicalPosition::new(config.x, config.y))
        .map_err(|error| format!("调整桌宠窗口位置失败：{error}"))?;
    write_pet_config(&config_path, &config);
    let _ = app.emit(PET_SESSION_EVENT, &session);
    Ok(())
}

/// 设置桌宠锁定状态（锁定后不可拖动与点击模型）
#[tauri::command]
pub fn set_live2d_pet_locked(app: tauri::AppHandle, locked: bool) -> Result<(), String> {
    let updated = {
        let manager = app.state::<Live2DPetManager>();
        manager.update_runtime(|runtime| {
            runtime.config.locked = locked;
        })
    };
    let Some((config_path, config, session)) = updated else {
        return Err("桌宠会话不存在".to_string());
    };
    write_pet_config(&config_path, &config);
    let _ = app.emit(PET_SESSION_EVENT, &session);
    Ok(())
}

/// 设置桌宠鼠标穿透状态
#[tauri::command]
pub fn set_live2d_pet_click_through(
    app: tauri::AppHandle,
    click_through: bool,
) -> Result<(), String> {
    let window = app
        .get_webview_window(PET_WINDOW_LABEL)
        .ok_or_else(|| "桌宠窗口尚未打开".to_string())?;
    window
        .set_ignore_cursor_events(click_through)
        .map_err(|error| format!("设置桌宠鼠标穿透失败：{error}"))?;
    let session = {
        let manager = app.state::<Live2DPetManager>();
        manager.set_click_through(click_through)
    }
    .ok_or_else(|| "桌宠会话不存在".to_string())?;
    let _ = app.emit(PET_SESSION_EVENT, &session);
    Ok(())
}

/// 按模型透明区域动态切换桌宠窗口鼠标穿透（不改变会话中的手动穿透开关）
#[tauri::command]
pub fn set_live2d_pet_passthrough(app: tauri::AppHandle, passthrough: bool) -> Result<(), String> {
    let window = app
        .get_webview_window(PET_WINDOW_LABEL)
        .ok_or_else(|| "桌宠窗口尚未打开".to_string())?;
    window
        .set_ignore_cursor_events(passthrough)
        .map_err(|error| format!("设置桌宠透明区域穿透失败：{error}"))?;
    Ok(())
}

/// 设置桌宠鼠标追踪开关（开启后视线与头部跟随鼠标移动）
#[tauri::command]
pub fn set_live2d_pet_mouse_follow(
    app: tauri::AppHandle,
    mouse_follow: bool,
) -> Result<(), String> {
    let updated = {
        let manager = app.state::<Live2DPetManager>();
        manager.update_runtime(|runtime| {
            runtime.config.mouse_follow = mouse_follow;
        })
    };
    let Some((config_path, config, session)) = updated else {
        return Err("桌宠会话不存在".to_string());
    };
    write_pet_config(&config_path, &config);
    let _ = app.emit(PET_SESSION_EVENT, &session);
    Ok(())
}

/// 关闭桌宠窗口
#[tauri::command]
pub fn close_live2d_pet(app: tauri::AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window(PET_WINDOW_LABEL) {
        window
            .close()
            .map_err(|error| format!("关闭桌宠窗口失败：{error}"))?;
    } else {
        flush_session_config(&app);
    }
    Ok(())
}
