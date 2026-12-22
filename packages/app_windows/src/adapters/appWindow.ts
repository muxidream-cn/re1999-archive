import { invoke } from "@tauri-apps/api/core"
import { listen } from "@tauri-apps/api/event"

import type { AppWindowAdapter } from "@app/core/adapters/appWindow/type"

export const createWindowsAppWindowAdapter = (): AppWindowAdapter => ({
  supported: true,
  setCloseBehavior: (behavior) => invoke<void>("set_app_close_behavior", { behavior }),
  setCloseAsk: (ask) => invoke<void>("set_app_close_ask", { ask }),
  confirmClose: (behavior) => invoke<void>("confirm_app_close", { behavior }),
  setLive2DResourceRoot: (root) => invoke<void>("set_live2d_resource_root", { root }),
  subscribeCloseRequested: (handler) => listen<void>("app-close-requested", () => handler()),
  subscribeNavigate: (handler) => listen<string>("app-tray-navigate", (event) => handler(event.payload)),
  subscribeSuspended: (handler) => listen<boolean>("app-window-suspended", (event) => handler(event.payload)),
})
