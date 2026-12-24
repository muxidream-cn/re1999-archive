#[cfg(target_os = "android")]
mod android_apk;
#[cfg(target_os = "windows")]
mod app_tray;
mod downloads;
mod github_proxy;
mod live2d;
mod live2d_download;
#[cfg(target_os = "windows")]
mod live2d_pet;
mod live2d_remote;
#[cfg(any(desktop, target_os = "android"))]
mod recognition;

// Manager 提供 get_webview_window，只在桌面端与 debug 构建的分支里用到；
// 移动端 release 构建会把这些分支整块剔除，因此按同样条件导入避免 unused 告警
#[cfg(any(desktop, debug_assertions))]
use tauri::Manager;

/// 关闭 WebView2 的原生右键菜单（仅 Windows）
///
/// Tauri 没有提供关闭默认菜单的配置项，只能通过 WebView2 的
/// `ICoreWebView2Settings::SetAreDefaultContextMenusEnabled` 处理。
/// 关闭后右键菜单由前端 `AppContextMenu` 接管渲染。
#[cfg(target_os = "windows")]
pub(crate) fn disable_native_context_menu(window: &tauri::WebviewWindow) {
    let result = window.with_webview(|webview| unsafe {
        let controller = webview.controller();
        // Settings 挂在 ICoreWebView2 上，Controller 只是宿主，需要先取 CoreWebView2
        let core = match controller.CoreWebView2() {
            Ok(core) => core,
            Err(error) => {
                log::warn!("获取 CoreWebView2 失败，原生右键菜单可能仍会出现: {error}");
                return;
            }
        };
        let settings = match core.Settings() {
            Ok(settings) => settings,
            Err(error) => {
                log::warn!("获取 WebView2 设置失败，原生右键菜单可能仍会出现: {error}");
                return;
            }
        };

        if let Err(error) = settings.SetAreDefaultContextMenusEnabled(false) {
            log::warn!("关闭 WebView2 原生右键菜单失败: {error}");
        }
    });

    if let Err(error) = result {
        log::warn!("访问 WebView 失败，无法关闭原生右键菜单: {error}");
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[allow(unused_mut)]
    let mut builder = tauri::Builder::default();
    // 只在桌面端注册 window-state 插件
    #[cfg(desktop)]
    {
        builder = builder
            .plugin(
                tauri_plugin_window_state::Builder::default()
                    // 不持久化可见性：隐藏到托盘后退出不会导致下次启动窗口不可见，启动时由 setup 显式显示
                    .with_state_flags(
                        tauri_plugin_window_state::StateFlags::all()
                            & !tauri_plugin_window_state::StateFlags::VISIBLE,
                    )
                    // 桌宠窗口位置由模型目录 pet.json 管理，跳过 window-state 保存与恢复
                    .with_denylist(&["live2d-pet"])
                    .build(),
            )
            .plugin(tauri_plugin_updater::Builder::new().build());
    }
    builder = builder
        .plugin(tauri_plugin_os::init())
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_pinia::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_status_bar::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        // 必须注册在 fs 之后，否则持久化 scope 不生效且 dev 模式会告警
        .plugin(tauri_plugin_persisted_scope::init());

    let builder = builder.manage(live2d_download::Live2DDownloadManager::new());
    #[cfg(any(desktop, target_os = "android"))]
    let builder = builder.manage(recognition::RecognitionManager::new());
    #[cfg(target_os = "windows")]
    let builder = builder.manage(live2d_pet::Live2DPetManager::new());
    #[cfg(target_os = "windows")]
    let builder = builder.manage(app_tray::AppShellState::default());

    #[cfg(target_os = "android")]
    let builder = builder.invoke_handler(tauri::generate_handler![
        downloads::save_remote_files,
        android_apk::download_android_apk,
        live2d::list_live2d_models,
        live2d::read_live2d_file,
        live2d::open_live2d_resource_folder,
        live2d::delete_live2d_model,
        live2d::get_live2d_default_resource_path,
        live2d_remote::resolve_github_repository,
        live2d_remote::list_github_branches,
        live2d_remote::list_github_directories,
        live2d_remote::list_remote_live2d_models,
        live2d_remote::inspect_remote_live2d_models,
        live2d_download::start_live2d_download_job,
        live2d_download::list_live2d_download_jobs,
        live2d_download::get_live2d_download_job,
        live2d_download::resume_live2d_download_job,
        live2d_download::cancel_live2d_download_job,
        recognition::get_recognition_model_status,
        recognition::install_recognition_models,
        recognition::list_recognition_versions,
        recognition::apply_recognition_version,
        recognition::remove_recognition_version,
        recognition::cancel_recognition_model_install,
        recognition::remove_recognition_models,
        recognition::get_recognition_default_resource_path,
        recognition::set_recognition_resource_root,
        recognition::open_recognition_resource_folder,
        recognition::read_recognition_image_file,
        recognition::scan_recognition_images,
        recognition::recognize_local_image,
        recognition::get_recognition_runtime_configs,
        recognition::set_recognition_runtime_config_shared,
        recognition::save_recognition_runtime_config
    ]);

    #[cfg(target_os = "windows")]
    let builder = builder.invoke_handler(tauri::generate_handler![
        downloads::save_remote_files,
        live2d::list_live2d_models,
        live2d::read_live2d_file,
        live2d::open_live2d_resource_folder,
        live2d::delete_live2d_model,
        live2d::get_live2d_default_resource_path,
        live2d_remote::resolve_github_repository,
        live2d_remote::list_github_branches,
        live2d_remote::list_github_directories,
        live2d_remote::list_remote_live2d_models,
        live2d_remote::inspect_remote_live2d_models,
        live2d_download::start_live2d_download_job,
        live2d_download::list_live2d_download_jobs,
        live2d_download::get_live2d_download_job,
        live2d_download::resume_live2d_download_job,
        live2d_download::cancel_live2d_download_job,
        live2d_pet::open_live2d_pet,
        live2d_pet::get_live2d_pet_session,
        live2d_pet::set_live2d_pet_always_on_top,
        live2d_pet::set_live2d_pet_click_through,
        live2d_pet::set_live2d_pet_locked,
        live2d_pet::set_live2d_pet_scale,
        live2d_pet::set_live2d_pet_passthrough,
        live2d_pet::set_live2d_pet_mouse_follow,
        live2d_pet::close_live2d_pet,
        app_tray::set_app_close_behavior,
        app_tray::set_app_close_ask,
        app_tray::confirm_app_close,
        app_tray::set_live2d_resource_root,
        recognition::get_recognition_model_status,
        recognition::install_recognition_models,
        recognition::list_recognition_versions,
        recognition::apply_recognition_version,
        recognition::remove_recognition_version,
        recognition::cancel_recognition_model_install,
        recognition::remove_recognition_models,
        recognition::get_recognition_default_resource_path,
        recognition::set_recognition_resource_root,
        recognition::open_recognition_resource_folder,
        recognition::recognize_local_image,
        recognition::read_recognition_image_file,
        recognition::scan_recognition_images,
        recognition::get_recognition_runtime_configs,
        recognition::set_recognition_runtime_config_shared,
        recognition::save_recognition_runtime_config
    ]);

    #[cfg(all(not(target_os = "android"), not(target_os = "windows")))]
    let builder = builder.invoke_handler(tauri::generate_handler![
        downloads::save_remote_files,
        live2d::list_live2d_models,
        live2d::read_live2d_file,
        live2d::open_live2d_resource_folder,
        live2d::delete_live2d_model,
        live2d::get_live2d_default_resource_path,
        live2d_remote::resolve_github_repository,
        live2d_remote::list_github_branches,
        live2d_remote::list_github_directories,
        live2d_remote::list_remote_live2d_models,
        live2d_remote::inspect_remote_live2d_models,
        live2d_download::start_live2d_download_job,
        live2d_download::list_live2d_download_jobs,
        live2d_download::get_live2d_download_job,
        live2d_download::resume_live2d_download_job,
        live2d_download::cancel_live2d_download_job,
        recognition::get_recognition_model_status,
        recognition::install_recognition_models,
        recognition::list_recognition_versions,
        recognition::apply_recognition_version,
        recognition::remove_recognition_version,
        recognition::cancel_recognition_model_install,
        recognition::remove_recognition_models,
        recognition::get_recognition_default_resource_path,
        recognition::set_recognition_resource_root,
        recognition::open_recognition_resource_folder,
        recognition::recognize_local_image,
        recognition::read_recognition_image_file,
        recognition::scan_recognition_images,
        recognition::get_recognition_runtime_configs,
        recognition::set_recognition_runtime_config_shared,
        recognition::save_recognition_runtime_config
    ]);

    builder
        .setup(|_app| {
            // 原生菜单开发与生产统一关闭：会被前端自定义菜单替代
            #[cfg(target_os = "windows")]
            if let Some(window) = _app.get_webview_window("main") {
                disable_native_context_menu(&window);
            }

            // 主窗口配置为启动隐藏，且 window-state 不再持久化可见性，这里显式显示
            #[cfg(desktop)]
            if let Some(window) = _app.get_webview_window("main") {
                if let Err(error) = window.show() {
                    log::warn!("显示主窗口失败：{error}");
                }
            }

            // 托盘菜单、关闭行为与主窗口挂起管理
            #[cfg(target_os = "windows")]
            app_tray::setup(_app.handle());

            // 仅 debug 构建打开调试面板；release 不需要控制台。
            // open_devtools 的门控是 any(debug_assertions, feature = "devtools")，
            // 必须用编译期属性剔除：cfg! 是运行时判断，release 下仍会参与编译并报 E0599
            #[cfg(debug_assertions)]
            {
                if let Some(window) = _app.get_webview_window("main") {
                    window.open_devtools();
                }

                _app.handle().plugin(
                    tauri_plugin_log::Builder::default()
                        .level(log::LevelFilter::Info)
                        .build(),
                )?;
            }

            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("运行 Tauri 应用程序时出错");
}
