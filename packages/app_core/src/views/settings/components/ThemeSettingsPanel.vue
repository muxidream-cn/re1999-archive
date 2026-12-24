<script setup lang="ts">
import { Check, ChevronRight, Eclipse, Image as ImageIcon, ImageOff, Moon, Sun } from "@lucide/vue"

import ResponsiveDialog from "@app/core/components/custom/dialog/ResponsiveDialog.vue"
import useSystem from "@app/core/hooks/useSystem"
import useTheme from "@app/core/hooks/useTheme"
import { ThemeMode } from "@app/core/types/system"
import { Button } from "@shadcn/ui/button"
import { Switch } from "@shadcn/ui/switch"

const { themeMode, isDark, prefersDark } = useTheme()
const { changeBG, clearBG } = useSystem()

/** 背景图设置抽屉开关 */
const bgDialogOpen = ref(false)

/** 是否跟随系统（theme = auto） */
const followSystem = computed(() => themeMode.value === ThemeMode.auto)
const lightActive = computed(() => themeMode.value === ThemeMode.light)
const darkActive = computed(() => themeMode.value === ThemeMode.dark)

/**
 * 切换跟随系统：开启写 auto；关闭时落到当前系统解析出的实际主题
 * @param value 开关新值
 */
const onFollowSystemChange = (value: boolean | "indeterminate") => {
  if (value === true) {
    themeMode.value = ThemeMode.auto
    return
  }
  themeMode.value = prefersDark.value ? ThemeMode.dark : ThemeMode.light
}

/**
 * 选择日间或夜间模式（同时退出跟随系统）
 * @param mode 目标主题
 */
const setTheme = (mode: typeof ThemeMode.light | typeof ThemeMode.dark) => {
  themeMode.value = mode
}

/** 打开背景图抽屉；深色模式下不可用 */
const openBackground = () => {
  if (isDark.value) return
  bgDialogOpen.value = true
}

/** 切换随机背景图：操作后保持抽屉打开，方便继续查看效果 */
const changeBackground = () => {
  void changeBG(true).catch((err: unknown) => console.warn("背景切换失败", err instanceof Error ? err.message : "未知错误"))
}

/** 清除当前背景图：操作后保持抽屉打开 */
const clearBackground = () => {
  clearBG()
}
</script>

<template>
  <div class="divide-y">
    <!-- 主题：跟随系统开关 + 日间 / 夜间单选 -->
    <div class="flex items-center justify-between gap-6 py-4">
      <span class="flex items-center gap-2 text-sm">
        <Eclipse class="text-muted-foreground size-4" />
        夜间模式跟随系统
      </span>
      <Switch :model-value="followSystem" aria-label="夜间模式跟随系统" @update:model-value="onFollowSystemChange" />
    </div>

    <template v-if="themeMode !== ThemeMode.auto">
      <button
        type="button"
        class="flex w-full items-center justify-between gap-6 py-4 text-left transition-colors"
        :aria-pressed="lightActive"
        @click="setTheme(ThemeMode.light)"
      >
        <span class="flex items-center gap-2 text-sm">
          <Sun class="text-muted-foreground size-4" />
          日间模式
        </span>
        <Check v-if="lightActive" class="text-primary size-4 shrink-0" />
      </button>

      <button
        type="button"
        class="flex w-full items-center justify-between gap-6 py-4 text-left transition-colors"
        :aria-pressed="darkActive"
        @click="setTheme(ThemeMode.dark)"
      >
        <span class="flex items-center gap-2 text-sm">
          <Moon class="text-muted-foreground size-4" />
          夜间模式
        </span>
        <Check v-if="darkActive" class="text-primary size-4 shrink-0" />
      </button>
    </template>
    <!-- 背景图：整行进入下一层抽屉 -->
    <button
      type="button"
      class="flex w-full items-center justify-between gap-6 py-4 text-left disabled:pointer-events-none disabled:opacity-50"
      :disabled="isDark"
      @click="openBackground"
    >
      <span class="flex min-w-0 flex-1 flex-col gap-1 text-left">
        <span class="text-sm">背景图</span>
        <span v-if="isDark" class="text-muted-foreground/70 text-xs">仅日间模式可用</span>
      </span>
      <ChevronRight class="text-muted-foreground size-4 shrink-0" />
    </button>
  </div>

  <ResponsiveDialog
    v-model:open="bgDialogOpen"
    title="背景图"
    description="切换随机壁纸或清除当前背景图"
    dialog-class="sm:max-w-sm"
    hide-mobile-footer
    :overlay-blur="false"
    overlay-class="bg-transparent"
  >
    <div class="flex flex-col gap-2 p-4">
      <Button variant="outline" class="h-auto w-full justify-start gap-2 py-2.5" @click="changeBackground">
        <ImageIcon class="size-4" />
        切换背景图
      </Button>
      <Button variant="outline" class="h-auto w-full justify-start gap-2 py-2.5" @click="clearBackground">
        <ImageOff class="size-4" />
        清除背景图
      </Button>
    </div>
  </ResponsiveDialog>
</template>
