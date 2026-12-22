<script setup lang="ts">
import { confirmAppClose, type AppCloseBehavior } from "@app/core/adapters/appWindow"
import useSettings from "@app/core/hooks/useSettings"
import { Button } from "@shadcn/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@shadcn/ui/dialog"

const open = defineModel<boolean>("open", { default: false })

const settings = useSettings()

/** 弹窗内选择的关闭方式 */
const selectedBehavior = ref<string>("minimize")
/** 是否每次关闭都询问 */
const askAlways = ref(true)
/** 正在提交关闭动作 */
const submitting = ref(false)

watch(
  open,
  (visible) => {
    if (!visible) return
    selectedBehavior.value = settings.getValue("general.closeBehavior")
    askAlways.value = settings.getValue("general.closeAsk")
  },
  { immediate: true }
)

/** 确认选择并写回设置，随后由宿主执行最小化或退出 */
const confirmClose = async () => {
  if (submitting.value) return
  submitting.value = true
  try {
    const behavior: AppCloseBehavior = selectedBehavior.value === "exit" ? "exit" : "minimize"
    settings.setValue("general.closeBehavior", behavior)
    settings.setValue("general.closeAsk", askAlways.value)
    open.value = false
    await confirmAppClose(behavior)
  } finally {
    submitting.value = false
  }
}
</script>

<template>
  <Dialog v-model:open="open">
    <DialogContent
      :show-close-button="false"
      class="border-border/60 bg-card/95 gap-0 overflow-hidden rounded-lg p-0 backdrop-blur-2xl sm:max-w-[430px]"
      @pointer-down-outside.prevent
    >
      <div class="border-border/60 from-primary/10 via-card/90 to-card/95 border-b bg-gradient-to-br px-5 py-4 text-left">
        <DialogHeader class="gap-1">
          <DialogTitle class="text-base font-semibold tracking-tight">关闭方式</DialogTitle>
          <DialogDescription class="text-muted-foreground text-xs leading-relaxed">
            请选择最小化到系统托盘，或直接关闭窗口退出应用。
          </DialogDescription>
        </DialogHeader>
      </div>

      <div class="flex flex-col gap-3 px-5 py-4">
        <div class="flex flex-col gap-2">
          <label
            class="border-border/60 flex cursor-pointer items-center gap-3 rounded-xl border px-3 py-2.5 text-left transition-colors"
            :class="selectedBehavior === 'minimize' ? 'bg-primary/10 border-primary/50' : 'bg-muted/20 hover:bg-muted/40'"
          >
            <input v-model="selectedBehavior" type="radio" value="minimize" class="accent-primary size-4 shrink-0" />
            <span class="flex min-w-0 flex-col gap-0.5">
              <span class="text-sm font-medium">最小化到托盘</span>
              <span class="text-muted-foreground text-[11px]">程序继续在后台运行，可从右下角托盘图标恢复</span>
            </span>
          </label>

          <label
            class="border-border/60 flex cursor-pointer items-center gap-3 rounded-xl border px-3 py-2.5 text-left transition-colors"
            :class="selectedBehavior === 'exit' ? 'bg-destructive/10 border-destructive/50' : 'bg-muted/20 hover:bg-muted/40'"
          >
            <input v-model="selectedBehavior" type="radio" value="exit" class="accent-destructive size-4 shrink-0" />
            <span class="flex min-w-0 flex-col gap-0.5">
              <span class="text-sm font-medium">直接关闭窗口</span>
              <span class="text-muted-foreground text-[11px]">退出整个应用，同时关闭桌宠与后台任务</span>
            </span>
          </label>
        </div>

        <label class="flex cursor-pointer items-center gap-2 text-xs">
          <input v-model="askAlways" type="checkbox" class="accent-primary size-3.5 shrink-0" />
          <span class="text-muted-foreground"> 每次关闭时都询问 </span>
        </label>
      </div>

      <DialogFooter class="border-border/60 bg-card/80 border-t px-5 py-3">
        <Button variant="outline" size="sm" :disabled="submitting" @click="open = false">取消</Button>
        <Button size="sm" :disabled="submitting" @click="confirmClose">确定</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
