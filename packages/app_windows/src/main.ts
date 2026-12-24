import "virtual:svg-icons/register"

import App from "@app/core/App.vue"
import pinia from "@app/core/stores"
import PetView from "@app/core/views/live2d/pet/Index.vue"
import { getCurrentWindow } from "@tauri-apps/api/window"
import { createPlugin } from "@tauri-store/pinia"
import { MotionPlugin } from "@vueuse/motion"
import { createApp } from "vue"

import { bootstrap } from "@/adapters"
import router from "@/router"

import "@app/core/assets/css/main.css"
import "@app/core/assets/css/style.css"
import "@app/core/assets/css/app.css"
import "@app/core/assets/css/animation.css"
import "@app/core/views/live2d/pet/pet.css"
import "@/assets/css/animation.css"
import "@/assets/css/main.css"
import "@/assets/css/style.css"
import "vue-sonner/style.css"

bootstrap()

/** 判断当前窗口是否为桌宠窗口（非 Tauri 环境下视为普通窗口） */
const isPetWindow = (() => {
  try {
    return getCurrentWindow().label === "live2d-pet"
  } catch {
    return false
  }
})()

if (isPetWindow) document.documentElement.classList.add("pet-window")

const app = createApp(isPetWindow ? PetView : App)

// 持久化到本地
pinia.use(createPlugin())

if (isPetWindow) {
  app.use(pinia).use(MotionPlugin).mount("#app")
} else {
  app.use(pinia).use(router).use(MotionPlugin).mount("#app")
}
