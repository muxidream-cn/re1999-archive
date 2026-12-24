<script lang="ts" setup>
import type { DrawerOverlayProps } from 'reka-ui'
import type { HTMLAttributes } from 'vue'
import { reactiveOmit } from '@vueuse/core'
import { cn } from '@app/core/lib/utils'
import { DrawerOverlay } from 'reka-ui'

const props = withDefaults(
  defineProps<
    DrawerOverlayProps & {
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
  <DrawerOverlay
    data-slot="drawer-overlay"
    v-bind="delegatedProps"
    :class="
      cn(
        'data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 bg-black/10 fixed inset-0 z-50',
        props.blur && 'supports-backdrop-filter:backdrop-blur-xs',
        props.class,
      )
    "
  />
</template>
