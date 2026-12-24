<script setup lang="ts">
import type { DialogOverlayProps } from 'reka-ui'
import type { HTMLAttributes } from 'vue'
import { reactiveOmit } from '@vueuse/core'
import { DialogOverlay } from 'reka-ui'
import { cn } from '@app/core/lib/utils'

const props = withDefaults(
  defineProps<
    DialogOverlayProps & {
      class?: HTMLAttributes['class']
      /** 是否对背后页面做背景模糊 */
      blur?: boolean
    }
  >(),
  { blur: true },
)

const delegatedProps = reactiveOmit(props, 'class', 'blur')
</script>

<template>
  <DialogOverlay
    data-slot="dialog-overlay"
    v-bind="delegatedProps"
    :class="cn('data-open:animate-in data-closed:animate-out data-closed:fade-out-0 data-open:fade-in-0 bg-black/80 duration-100 fixed inset-0 isolate z-50', props.blur && 'supports-backdrop-filter:backdrop-blur-xs', props.class)"
  >
    <slot />
  </DialogOverlay>
</template>
