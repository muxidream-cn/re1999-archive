//! Windows 托盘、主窗口关闭行为与主窗口挂起（释放渲染性能）管理

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;

use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Listener, Manager, WindowEvent};

use crate::live2d_pet;

/// 主窗口标签（与 tauri.conf.json 中默认窗口一致）
const MAIN_WINDOW_LABEL: &str = "main";
/// 托盘菜单发起的路由跳转事件
const TRAY_NAVIGATE_EVENT: &str = "app-tray-navigate";
/// 主窗口挂起状态事件（载荷为 bool，true 表示窗口已不可见，应释放渲染）
const WINDOW_SUSPENDED_EVENT: &str = "app-window-suspended";
/// 主窗口关闭请求事件（通知前端弹出关闭方式询问）
const CLOSE_REQUESTED_EVENT: &str = "app-close-requested";

const MENU_SHOW_MAIN: &str = "show_main";
const MENU_OPEN_SETTINGS: &str = "open_settings";
const MENU_OPEN_PET_PANEL: &str = "open_pet_panel";
const MENU_PET_OPEN: &str = "pet_open";
const MENU_PET_ALWAYS_ON_TOP: &str = "pet_always_on_top";
const MENU_PET_LOCKED: &str = "pet_locked";
const MENU_PET_CLICK_THROUGH: &str = "pet_click_through";
const MENU_PET_MOUSE_FOLLOW: &str = "pet_mouse_follow";
const MENU_PET_CLOSE: &str = "pet_close";
const MENU_QUIT_APP: &str = "quit_app";
const MENU_PET_MODEL_PREFIX: &str = "pet_model:";

/// 主程序窗口行为状态
pub struct AppShellState {
    /// 关闭主窗口时最小化到托盘（false 为直接退出）
    close_to_tray: AtomicBool,
    /// 关闭主窗口时是否弹出询问（true 时由前端弹窗决定关闭方式）
    ask_before_close: AtomicBool,
    /// 应用正在退出时不拦截主窗口关闭事件
    exiting: AtomicBool,
    /// 主窗口 WebView 是否已挂起
    webview_suspended: AtomicBool,
    /// 前端同步的 Live2D 资源根目录（用于托盘列出本地模型）
    resource_root: Mutex<String>,
    /// 最近一次选择或打开的模型相对路径（桌宠关闭后仍可用于再次开启）
    selected_model: Mutex<String>,
}

impl Default for AppShellState {
    fn default() -> Self {
        Self {
            close_to_tray: AtomicBool::new(true),
            ask_before_close: AtomicBool::new(true),
            exiting: AtomicBool::new(false),
            webview_suspended: AtomicBool::new(false),
            resource_root: Mutex::new(String::new()),
            selected_model: Mutex::new(String::new()),
        }
    }
}

struct TrayMenuHandles {
    model_submenu: Submenu<tauri::Wry>,
    always_on_top: CheckMenuItem<tauri::Wry>,
    locked: CheckMenuItem<tauri::Wry>,
    click_through: CheckMenuItem<tauri::Wry>,
    mouse_follow: CheckMenuItem<tauri::Wry>,
    pet_open: MenuItem<tauri::Wry>,
    pet_close: MenuItem<tauri::Wry>,
}

/// 记录最近选择的桌宠模型（供托盘勾选状态与再次开启使用）
pub(crate) fn remember_pet_model(app: &AppHandle, model_path: &str) {
    let state = app.state::<AppShellState>();
    let normalized = model_path.trim().replace('\\', "/");
    if let Ok(mut guard) = state.selected_model.lock() {
        *guard = normalized;
    };
}

fn read_resource_root(app: &AppHandle) -> String {
    let state = app.state::<AppShellState>();
    state.resource_root.lock().map(|guard| guard.clone()).unwrap_or_default()
}

fn read_selected_model(app: &AppHandle) -> String {
    let state = app.state::<AppShellState>();
    state.selected_model.lock().map(|guard| guard.clone()).unwrap_or_default()
}

/// 初始化托盘图标与主窗口事件监听，失败只记录日志不影响主流程
pub fn setup(app: &AppHandle) {
    if let Err(error) = init_tray(app) {
        log::warn!("初始化系统托盘失败：{error}");
    }
    attach_main_window_events(app);

    // 桌宠会话变化时同步托盘菜单勾选与可用状态
    let app_for_listen = app.clone();
    app.listen(live2d_pet::PET_SESSION_EVENT, move |_| {
        sync_pet_menu(&app_for_listen);
    });
}

fn init_tray(app: &AppHandle) -> tauri::Result<()> {
    let show_main = MenuItem::with_id(app, MENU_SHOW_MAIN, "显示主窗口", true, None::<&str>)?;

    // 桌宠设置子菜单：模型选择、开启/关闭、行为开关与打开控制面板
    let model_submenu = Submenu::new(app, "选择模型", true)?;
    let model_separator = PredefinedMenuItem::separator(app)?;
    let pet_open = MenuItem::with_id(app, MENU_PET_OPEN, "开启桌宠", true, None::<&str>)?;
    let pet_close = MenuItem::with_id(app, MENU_PET_CLOSE, "关闭桌宠", false, None::<&str>)?;
    let behavior_separator = PredefinedMenuItem::separator(app)?;
    let always_on_top = CheckMenuItem::with_id(app, MENU_PET_ALWAYS_ON_TOP, "置顶显示", false, false, None::<&str>)?;
    let locked = CheckMenuItem::with_id(app, MENU_PET_LOCKED, "锁定桌宠", false, false, None::<&str>)?;
    let click_through = CheckMenuItem::with_id(app, MENU_PET_CLICK_THROUGH, "鼠标穿透", false, false, None::<&str>)?;
    let mouse_follow = CheckMenuItem::with_id(app, MENU_PET_MOUSE_FOLLOW, "鼠标追踪", false, false, None::<&str>)?;
    let panel_separator = PredefinedMenuItem::separator(app)?;
    let open_pet_panel = MenuItem::with_id(app, MENU_OPEN_PET_PANEL, "打开控制面板", true, None::<&str>)?;
    let pet_submenu = Submenu::with_items(
        app,
        "桌宠设置",
        true,
        &[
            &model_submenu,
            &model_separator,
            &pet_open,
            &pet_close,
            &behavior_separator,
            &always_on_top,
            &locked,
            &click_through,
            &mouse_follow,
            &panel_separator,
            &open_pet_panel,
        ],
    )?;

    let separator = PredefinedMenuItem::separator(app)?;
    let open_settings = MenuItem::with_id(app, MENU_OPEN_SETTINGS, "设置", true, None::<&str>)?;
    let quit_app = MenuItem::with_id(app, MENU_QUIT_APP, "退出应用", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&show_main, &pet_submenu, &separator, &open_settings, &quit_app])?;

    app.manage(TrayMenuHandles {
        model_submenu,
        always_on_top,
        locked,
        click_through,
        mouse_follow,
        pet_open,
        pet_close,
    });

    let mut builder = TrayIconBuilder::with_id("main-tray")
        .menu(&menu)
        .tooltip("默默的小站：游戏壁纸")
        // 左键点击恢复主窗口，右键弹出托盘菜单
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| handle_menu_event(app, event.id().as_ref()))
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show_main_window(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }
    builder.build(app)?;
    sync_pet_menu(app);
    Ok(())
}

fn handle_menu_event(app: &AppHandle, id: &str) {
    if let Some(model_path) = id.strip_prefix(MENU_PET_MODEL_PREFIX) {
        open_pet_model(app, model_path);
        return;
    }
    match id {
        MENU_SHOW_MAIN => show_main_window(app),
        MENU_OPEN_SETTINGS => navigate_main(app, "/settings"),
        MENU_OPEN_PET_PANEL => navigate_main(app, "/wallpaper/live2d"),
        MENU_PET_OPEN => open_selected_pet_model(app),
        MENU_PET_ALWAYS_ON_TOP => toggle_pet_state(app, id),
        MENU_PET_LOCKED => toggle_pet_state(app, id),
        MENU_PET_CLICK_THROUGH => toggle_pet_state(app, id),
        MENU_PET_MOUSE_FOLLOW => toggle_pet_state(app, id),
        MENU_PET_CLOSE => {
            if let Err(error) = live2d_pet::close_live2d_pet(app.clone()) {
                log::warn!("托盘关闭桌宠失败：{error}");
            }
            sync_pet_menu(app);
        }
        MENU_QUIT_APP => exit_app(app),
        _ => {}
    }
}

/// 列出当前资源根目录下已有的本地模型
fn local_models(app: &AppHandle) -> Vec<String> {
    let root = read_resource_root(app);
    if root.trim().is_empty() {
        return Vec::new();
    }
    crate::live2d::list_live2d_models(root).unwrap_or_else(|error| {
        log::warn!("托盘读取本地 Live2D 模型列表失败：{error}");
        Vec::new()
    })
}

/// 按当前资源目录与桌宠状态重建“选择模型”子菜单
fn refresh_model_menu(app: &AppHandle) {
    let Some(handles) = app.try_state::<TrayMenuHandles>() else {
        return;
    };
    while let Ok(Some(_)) = handles.model_submenu.remove_at(0) {}
    let models = local_models(app);
    if models.is_empty() {
        if let Ok(item) = MenuItem::with_id(app, "pet_model_none", "未发现本地模型", false, None::<&str>) {
            let _ = handles.model_submenu.append(&item);
        }
        return;
    }
    let current_model = live2d_pet::get_live2d_pet_session(app.clone())
        .map(|session| session.model_path)
        .filter(|model| !model.is_empty())
        .unwrap_or_else(|| read_selected_model(app));
    for model in models {
        let checked = model == current_model;
        let item_id = format!("{MENU_PET_MODEL_PREFIX}{model}");
        if let Ok(item) = CheckMenuItem::with_id(app, item_id, &model, true, checked, None::<&str>) {
            let _ = handles.model_submenu.append(&item);
        }
    }
}

/// 根据当前桌宠会话刷新托盘子菜单的勾选与可用状态
fn sync_pet_menu(app: &AppHandle) {
    let Some(handles) = app.try_state::<TrayMenuHandles>() else {
        return;
    };
    let session = live2d_pet::get_live2d_pet_session(app.clone());
    let enabled = session.is_some();
    let has_resource_root = !read_resource_root(app).trim().is_empty();
    let _ = handles.pet_open.set_enabled(!enabled && has_resource_root);
    let _ = handles.pet_close.set_enabled(enabled);
    let _ = handles.always_on_top.set_enabled(enabled);
    let _ = handles.always_on_top.set_checked(session.as_ref().map(|item| item.always_on_top).unwrap_or(false));
    let _ = handles.locked.set_enabled(enabled);
    let _ = handles.locked.set_checked(session.as_ref().map(|item| item.locked).unwrap_or(false));
    let _ = handles.click_through.set_enabled(enabled);
    let _ = handles.click_through.set_checked(session.as_ref().map(|item| item.click_through).unwrap_or(false));
    let _ = handles.mouse_follow.set_enabled(enabled);
    let _ = handles.mouse_follow.set_checked(session.as_ref().map(|item| item.mouse_follow).unwrap_or(false));
    refresh_model_menu(app);
}

/// 用指定模型打开桌宠（已开启则切换模型）
fn open_pet_model(app: &AppHandle, model_path: &str) {
    let model_path = model_path.trim().to_string();
    if model_path.is_empty() {
        return;
    }
    let root = read_resource_root(app);
    if root.trim().is_empty() {
        log::warn!("托盘打开桌宠失败：尚未配置 Live2D 资源目录");
        sync_pet_menu(app);
        return;
    }
    remember_pet_model(app, &model_path);
    let app_handle = app.clone();
    tauri::async_runtime::spawn(async move {
        if let Err(error) = live2d_pet::open_live2d_pet(app_handle.clone(), root, model_path).await {
            log::warn!("托盘打开桌宠失败：{error}");
        }
    });
    sync_pet_menu(app);
}

/// 托盘“开启桌宠”：优先使用最近选择的模型，否则取本地模型列表首项
fn open_selected_pet_model(app: &AppHandle) {
    let selected = read_selected_model(app);
    let models = local_models(app);
    let model = if !selected.is_empty() && (models.is_empty() || models.contains(&selected)) {
        selected
    } else if models.iter().any(|model| model == "300301_hujisheng" || model.ends_with("/300301_hujisheng")) {
        models
            .iter()
            .find(|model| *model == "300301_hujisheng" || model.ends_with("/300301_hujisheng"))
            .cloned()
            .unwrap_or_default()
    } else {
        models.first().cloned().unwrap_or_default()
    };
    if model.is_empty() {
        log::warn!("托盘开启桌宠失败：未在资源目录中发现可用模型");
        sync_pet_menu(app);
        return;
    }
    open_pet_model(app, &model);
}

/// 切换托盘菜单对应的桌宠开关
fn toggle_pet_state(app: &AppHandle, id: &str) {
    let Some(session) = live2d_pet::get_live2d_pet_session(app.clone()) else {
        sync_pet_menu(app);
        return;
    };
    let result = match id {
        MENU_PET_ALWAYS_ON_TOP => live2d_pet::set_live2d_pet_always_on_top(app.clone(), !session.always_on_top),
        MENU_PET_LOCKED => live2d_pet::set_live2d_pet_locked(app.clone(), !session.locked),
        MENU_PET_CLICK_THROUGH => live2d_pet::set_live2d_pet_click_through(app.clone(), !session.click_through),
        MENU_PET_MOUSE_FOLLOW => live2d_pet::set_live2d_pet_mouse_follow(app.clone(), !session.mouse_follow),
        _ => Ok(()),
    };
    if let Err(error) = result {
        log::warn!("托盘切换桌宠状态失败：{error}");
    }
    sync_pet_menu(app);
}

fn attach_main_window_events(app: &AppHandle) {
    let Some(window) = app.get_webview_window(MAIN_WINDOW_LABEL) else {
        log::warn!("未找到主窗口，无法注册关闭行为监听");
        return;
    };
    let app_handle = app.clone();
    window.on_window_event(move |event| match event {
        WindowEvent::CloseRequested { api, .. } => {
            let state = app_handle.state::<AppShellState>();
            if state.exiting.load(Ordering::SeqCst) {
                return;
            }
            api.prevent_close();
            if state.ask_before_close.load(Ordering::SeqCst) {
                if let Err(error) = app_handle.emit_to(MAIN_WINDOW_LABEL, CLOSE_REQUESTED_EVENT, ()) {
                    log::warn!("发送主窗口关闭询问事件失败：{error}");
                }
            } else if state.close_to_tray.load(Ordering::SeqCst) {
                hide_main_to_tray(&app_handle);
            } else {
                exit_app(&app_handle);
            }
        }
        WindowEvent::Resized(_) => {
            if let Some(window) = app_handle.get_webview_window(MAIN_WINDOW_LABEL) {
                // 隐藏到托盘时窗口不可见但不算最小化，一并视为挂起
                let suspended = !window.is_visible().unwrap_or(true) || window.is_minimized().unwrap_or(false);
                set_main_suspended(&app_handle, suspended);
            }
        }
        _ => {}
    });
}

/// 隐藏主窗口到托盘并挂起 WebView 渲染
fn hide_main_to_tray(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(MAIN_WINDOW_LABEL) {
        if let Err(error) = window.hide() {
            log::warn!("隐藏主窗口到托盘失败：{error}");
        }
    }
    set_main_suspended(app, true);
}

/// 从托盘恢复显示主窗口并恢复 WebView 渲染
fn show_main_window(app: &AppHandle) {
    let Some(window) = app.get_webview_window(MAIN_WINDOW_LABEL) else {
        return;
    };
    if window.is_minimized().unwrap_or(false) {
        let _ = window.unminimize();
    }
    if let Err(error) = window.show() {
        log::warn!("显示主窗口失败：{error}");
    }
    let _ = window.set_focus();
    set_main_suspended(app, false);
}

/// 显示主窗口并跳转到指定路由
fn navigate_main(app: &AppHandle, path: &str) {
    show_main_window(app);
    if let Err(error) = app.emit_to(MAIN_WINDOW_LABEL, TRAY_NAVIGATE_EVENT, path) {
        log::warn!("发送托盘跳转事件失败：{error}");
    }
}

/// 退出应用：标记允许退出、同步关闭桌宠窗口并退出事件循环
fn exit_app(app: &AppHandle) {
    let state = app.state::<AppShellState>();
    state.exiting.store(true, Ordering::SeqCst);
    if let Some(pet_window) = app.get_webview_window(live2d_pet::PET_WINDOW_LABEL) {
        let _ = pet_window.close();
    }
    app.exit(0);
}

/// 切换主窗口挂起状态：释放/恢复 WebView 渲染并通知前端暂停动画
fn set_main_suspended(app: &AppHandle, suspended: bool) {
    let state = app.state::<AppShellState>();
    if state.webview_suspended.swap(suspended, Ordering::SeqCst) == suspended {
        return;
    }
    set_main_webview_visible(app, !suspended);
    if let Err(error) = app.emit_to(MAIN_WINDOW_LABEL, WINDOW_SUSPENDED_EVENT, suspended) {
        log::warn!("发送主窗口挂起状态失败：{error}");
    }
}

/// 通过 WebView2 控制器开关主窗口 WebView 可见性，隐藏时停止渲染与输入处理
fn set_main_webview_visible(app: &AppHandle, visible: bool) {
    let Some(window) = app.get_webview_window(MAIN_WINDOW_LABEL) else {
        return;
    };
    let result = window.with_webview(move |webview| unsafe {
        let controller = webview.controller();
        if let Err(error) = controller.SetIsVisible(visible) {
            log::warn!("设置主窗口 WebView 可见性失败：{error}");
        }
    });
    if let Err(error) = result {
        log::warn!("访问主窗口 WebView 失败：{error}");
    }
}

/// 将前端传入的关闭行为解析为「是否最小化到托盘」
fn parse_close_behavior(behavior: &str) -> Result<bool, String> {
    match behavior {
        "minimize" => Ok(true),
        "exit" => Ok(false),
        other => Err(format!("未知的关闭行为：{other}")),
    }
}

/// 同步主窗口关闭行为设置到宿主
#[tauri::command]
pub fn set_app_close_behavior(app: AppHandle, behavior: String) -> Result<(), String> {
    let close_to_tray = parse_close_behavior(&behavior)?;
    let state = app.state::<AppShellState>();
    state.close_to_tray.store(close_to_tray, Ordering::SeqCst);
    Ok(())
}

/// 同步关闭主窗口时是否弹窗询问到宿主
#[tauri::command]
pub fn set_app_close_ask(app: AppHandle, ask: bool) -> Result<(), String> {
    let state = app.state::<AppShellState>();
    state.ask_before_close.store(ask, Ordering::SeqCst);
    Ok(())
}

/// 前端关闭询问弹窗确认后执行对应关闭动作
#[tauri::command]
pub fn confirm_app_close(app: AppHandle, behavior: String) -> Result<(), String> {
    let close_to_tray = parse_close_behavior(&behavior)?;
    let state = app.state::<AppShellState>();
    state.close_to_tray.store(close_to_tray, Ordering::SeqCst);
    if close_to_tray {
        hide_main_to_tray(&app);
    } else {
        exit_app(&app);
    }
    Ok(())
}

/// 同步 Live2D 资源根目录到宿主，供托盘列出本地已有模型
#[tauri::command]
pub fn set_live2d_resource_root(app: AppHandle, root: String) -> Result<(), String> {
    {
        let state = app.state::<AppShellState>();
        let mut guard = state
            .resource_root
            .lock()
            .map_err(|_| "写入 Live2D 资源目录失败".to_string())?;
        *guard = root.trim().to_string();
    }
    sync_pet_menu(&app);
    Ok(())
}
