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
    data-slot="sheet-overlay"
    :class="cn('bg-black/80 fixed inset-0 z-50 duration-100 data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0', props.blur && 'supports-backdrop-filter:backdrop-blur-xs', props.class)"
    v-bind="delegatedProps"
  >
    <slot />
  </DialogOverlay>
</template>
