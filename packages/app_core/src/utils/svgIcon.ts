import { defineComponent, h, markRaw, type Component } from "vue"

import SvgIcon from "@app/core/components/custom/icons/SvgIcon.vue"

/**
 * 基于 SvgIcon 生成指定 SVG symbol 的图标组件（用于非 lucide 图标）
 * @param name 图标名称（对应 packages/shared-assets/icons 下的文件名）
 */
export const createSvgIcon = (name: string): Component =>
  markRaw(
    defineComponent({
      name: `SvgIcon-${name}`,
      setup(_, { attrs }) {
        return () => h(SvgIcon, { name, ...attrs })
      },
    })
  )
