<script setup lang="ts">
import { ChevronRight } from "@lucide/vue"

import MobileDrawer from "@app/core/components/custom/drawer/MobileDrawer.vue"
import SettingsSectionContent from "@app/core/views/settings/components/SettingsSectionContent.vue"
import { getVisibleSections } from "@app/core/views/settings/config"
import { Card, CardContent } from "@shadcn/ui/card"

import type { SettingsSectionConfig } from "@app/core/views/settings/types"

const route = useRoute()
const router = useRouter()

/** 与桌面端共用同一份按端能力过滤后的分区配置 */
const visibleSections = getVisibleSections()
/** 通用分区仍以现有卡片形式直接展示 */
const generalSection = visibleSections.find((section) => section.id === "general") ?? null
/** 其余分区进入右入抽屉 */
const entrySections = visibleSections.filter((section) => section.id !== "general")

/**
 * 查询参数里可打开的抽屉分区；general、不可用分区和无参数都视为首屏
 * @param value 路由查询参数原始值
 */
const resolveSectionId = (value: unknown): string | null => {
  if (typeof value !== "string") return null
  return entrySections.some((section) => section.id === value) ? value : null
}

const openSectionId = ref<string | null>(resolveSectionId(route.query.section))

/**
 * 同步分区到现有 section 查询参数；关闭时移除该参数
 * @param id 当前打开的分区 id，null 表示回到首屏
 */
const syncSectionQuery = (id: string | null) => {
  const { section: _section, ...rest } = route.query
  const query = id ? { ...rest, section: id } : rest
  if (route.query.section === id || (!id && route.query.section === undefined)) return
  void router.replace({ path: route.path, query })
}

const openSection = (section: SettingsSectionConfig) => {
  openSectionId.value = section.id
  syncSectionQuery(section.id)
}

const closeSection = (id: string) => {
  if (openSectionId.value !== id) return
  openSectionId.value = null
  syncSectionQuery(null)
}

/**
 * 处理抽屉的开关通知；关闭必须经由这里同步查询参数
 * @param id 对应分区
 * @param open 目标开关状态
 */
const handleDrawerOpen = (id: string, open: boolean) => {
  const section = entrySections.find((item) => item.id === id)
  if (!section) return
  if (open) openSection(section)
  else closeSection(id)
}

/** 从侧边栏子菜单等外部入口进入或改变 section 时，打开对应抽屉 */
watch(
  () => route.query.section,
  (value) => {
    const id = resolveSectionId(value)
    if (id !== openSectionId.value) openSectionId.value = id
  }
)
</script>

<template>
  <div class="settings-page mx-auto h-full w-full overflow-y-auto p-1 pb-8 text-left">
    <div class="flex flex-col gap-4">
      <!-- 通用设置保持原有卡片和字段布局不变 -->
      <div v-if="generalSection" :id="generalSection.id" class="scroll-mt-4">
        <p class="text-muted-foreground px-1 pb-2 text-xs font-medium">{{ generalSection.title }}</p>
        <Card>
          <CardContent>
            <SettingsSectionContent :section="generalSection" />
          </CardContent>
        </Card>
      </div>

      <!-- 其余设置作为二级入口，按配置顺序和当前端可用能力生成 -->
      <div v-if="entrySections.length" class="scroll-mt-4">
        <p class="text-muted-foreground px-1 pb-2 text-xs font-medium">功能</p>
        <div class="bg-card overflow-hidden rounded-xl border shadow-sm">
          <button
            v-for="section in entrySections"
            :key="section.id"
            type="button"
            class="hover:bg-muted/50 active:bg-muted flex w-full items-center gap-3 border-b px-4 py-3 text-left transition-colors last:border-b-0"
            @click="openSection(section)"
          >
            <span class="bg-muted text-muted-foreground flex size-8 shrink-0 items-center justify-center rounded-lg">
              <component :is="section.icon" v-if="section.icon" class="size-4" />
            </span>
            <span class="min-w-0 flex-1 truncate text-sm font-medium">{{ section.title }}</span>
            <ChevronRight class="text-muted-foreground size-4 shrink-0" />
          </button>
        </div>
      </div>
    </div>

    <!-- 二级设置：标题只由抽屉顶部栏显示，正文复用桌面卡片内容 -->
    <MobileDrawer
      v-for="section in entrySections"
      :key="section.id"
      :open="openSectionId === section.id"
      :title="section.title"
      @update:open="(value: boolean) => handleDrawerOpen(section.id, value)"
    >
      <div class="settings-page p-4">
        <Card>
          <CardContent>
            <SettingsSectionContent :section="section" />
          </CardContent>
        </Card>
      </div>
    </MobileDrawer>
  </div>
</template>
