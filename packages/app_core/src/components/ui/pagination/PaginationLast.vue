<script setup lang="ts">
import type { PaginationLastProps } from "reka-ui"
import type { HTMLAttributes } from "vue"
import type { ButtonVariants } from "@shadcn/ui/button"
import { ChevronsRight } from "@lucide/vue"
import { reactiveOmit } from "@vueuse/core"
import { PaginationLast, useForwardProps } from "reka-ui"
import { buttonVariants } from "@shadcn/ui/button"
import { cn } from "@app/core/lib/utils"

const props = withDefaults(
  defineProps<
    PaginationLastProps & {
      size?: ButtonVariants["size"]
      class?: HTMLAttributes["class"]
    }
  >(),
  {
    size: "default",
  }
)

const delegatedProps = reactiveOmit(props, "class", "size")
const forwarded = useForwardProps(delegatedProps)
</script>

<template>
  <PaginationLast
    data-slot="pagination-last"
    :class="cn(buttonVariants({ variant: 'ghost', size }), props.class)"
    v-bind="forwarded"
  >
    <slot>
      <span class="sr-only">最后一页</span>
      <ChevronsRight data-icon="inline-end" />
    </slot>
  </PaginationLast>
</template>
