<script setup lang="ts">
import { ChevronDown, Plus, RefreshCw, Search } from "@lucide/vue"

import { RoleCreateRequest, RoleManageItem, RoleUpdateRequest } from "@app/core/apis/role/type"
import MobileDrawer from "@app/core/components/custom/drawer/MobileDrawer.vue"
import useDevice from "@app/core/hooks/useDevice"
import useRoleManage from "@app/core/hooks/useRoleManage"
import useRolePrefs from "@app/core/views/role/useRolePrefs"
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@shadcn/ui/sheet"

import RoleActiveFilters from "./components/RoleActiveFilters.vue"
import RoleColumnSettings from "./components/RoleColumnSettings.vue"
import RoleDeleteDialog from "./components/RoleDeleteDialog.vue"
import RoleDetailSheet from "./components/RoleDetailSheet.vue"
import RoleFilterPanel from "./components/RoleFilterPanel.vue"
import RoleFooterBar from "./components/RoleFooterBar.vue"
import RoleFormSheet from "./components/RoleFormSheet.vue"
import RoleTable from "./components/RoleTable.vue"

const { columnOptions, visibleColumnKeys, setColumnVisible, timeFormat, pageSize, resetPrefs } = useRolePrefs()
const { isMobile } = useDevice()

/** 筛选抽屉开关(移动端顶部半屏 / 桌面端右侧面板)；筛选条件本身仍由同一组 v-model 即时控制 */
const filterOpen = ref(false)

const {
  roleList,
  isLoading,
  isSubmitting,
  keyword,
  campSelect,
  raceSelect,
  statusSelect,
  campOptions,
  raceOptions,
  statusOptions,
  filteredList,
  hasActiveFilter,
  page,
  pageCount,
  pagedList,
  fetchRoleList,
  createRole,
  updateRole,
  deleteRole,
  resetFilters,
} = useRoleManage({ pageSize })

/** 生效中的筛选条件数量(按关键字/阵营/种族/状态分组统计)，用于筛选按钮上的提示 */
const activeFilterCount = computed(() => {
  let count = keyword.value.trim() ? 1 : 0
  if (campSelect.value.length) count++
  if (raceSelect.value.length) count++
  if (statusSelect.value.length) count++
  return count
})

/** 表格滚动控制(切换页码/每页条数后回到顶部) */
const tableRef = ref<InstanceType<typeof RoleTable> | null>(null)

watch([page, pageSize], () => {
  tableRef.value?.scrollToTop()
})

onMounted(fetchRoleList)

/** 新增角色抽屉开关 */
const sheetOpen = ref(false)

/** 删除确认弹窗开关 */
const deleteOpen = ref(false)
/** 待删除的角色 */
const deletingRole = ref<RoleManageItem | null>(null)

/** 详情抽屉开关 */
const detailOpen = ref(false)
/** 详情抽屉是否以编辑态打开(列表「编辑」入口) */
const detailEditOnOpen = ref(false)
/** 当前查看的角色 id(从列表派生数据，保证编辑后立即最新) */
const detailRoleId = ref<number | null>(null)
/** 当前查看的角色 */
const detailRole = computed(() => (detailRoleId.value === null ? null : (roleList.value.find((item) => item.id === detailRoleId.value) ?? null)))

/**
 * 打开角色详情抽屉
 * @param role 目标角色
 */
const openDetail = (role: RoleManageItem) => {
  detailRoleId.value = role.id
  detailEditOnOpen.value = false
  detailOpen.value = true
}

/**
 * 直接编辑：打开详情抽屉并进入编辑态，与详情内的编辑完全一致
 * @param role 目标角色
 */
const openEdit = (role: RoleManageItem) => {
  detailRoleId.value = role.id
  detailEditOnOpen.value = true
  detailOpen.value = true
}

/** 角色在列表中被删除/移除后自动收起详情 */
watch(detailRole, (role) => {
  if (!role) detailOpen.value = false
})

/** 打开新增抽屉 */
const openCreate = () => {
  sheetOpen.value = true
}

/**
 * 提交新增，成功后关闭抽屉
 * @param data 新增请求体
 */
const handleCreate = async (data: RoleCreateRequest) => {
  const ok = await createRole(data)
  if (ok) sheetOpen.value = false
}

/**
 * 详情抽屉内提交修改，成功后抽屉保持打开，由最新列表数据回到只读态
 * @param data 修改请求体
 */
const handleDetailUpdate = async (data: RoleUpdateRequest) => {
  await updateRole(data)
}

/**
 * 打开删除确认
 * @param role 目标角色
 */
const openDelete = (role: RoleManageItem) => {
  deletingRole.value = role
  deleteOpen.value = true
}

/**
 * 提交删除(status 置 0)，成功后关闭确认弹窗
 * @param role 目标角色
 */
const handleDelete = async (role: RoleManageItem) => {
  const ok = await deleteRole(role.id)
  if (ok) deleteOpen.value = false
}
</script>

<template>
  <div class="flex h-full min-h-0 w-full flex-col gap-2 pb-2">
    <!-- 页头工具条：左侧筛选与新建，右侧列表设置与刷新 -->
    <div class="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b pb-2">
      <!-- <div class="flex flex-col gap-1">
        <h1 class="font-heading scroll-m-20 text-center text-2xl font-semibold tracking-tight text-balance md:text-left md:text-3xl">角色管理</h1>
        <p class="text-muted-foreground text-center text-xs md:text-left">维护角色名称、阵营、种族与标签，删除操作通过状态标记完成</p>
      </div> -->

      <div class="flex items-center gap-2">
        <Button variant="outline" size="lg" title="打开筛选" :aria-expanded="filterOpen" @click="filterOpen = true">
          <Search />
          <span>筛选</span>
          <span
            v-if="activeFilterCount"
            class="bg-primary text-primary-foreground ml-0.5 rounded-full px-1 text-[10px] leading-4 font-medium tabular-nums"
            :title="`已应用 ${activeFilterCount} 项筛选`"
          >
            {{ activeFilterCount }}
          </span>
        </Button>
        <Button size="lg" title="新建角色" @click="openCreate">
          <Plus />
          <span class="md:hidden">新建</span>
          <span class="hidden md:inline">新建角色</span>
        </Button>
      </div>

      <div class="flex items-center gap-2">
        <RoleColumnSettings
          v-model:time-format="timeFormat"
          v-model:page-size="pageSize"
          size="lg"
          :column-options="columnOptions"
          @toggle-column="setColumnVisible"
          @reset="resetPrefs"
        />
        <Button variant="outline" size="lg" :disabled="isLoading" title="刷新角色列表" @click="fetchRoleList">
          <RefreshCw />
          <span class="hidden md:inline">刷新</span>
        </Button>
      </div>
    </div>

    <!-- 列表面板：内部唯一滚动区域 + 底部固定栏 -->
    <div class="bg-card flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border shadow-sm">
      <!-- 已选筛选标签固定在表格上方，收起筛选抽屉后仍可查看已选条件并清空 -->
      <RoleActiveFilters
        v-if="hasActiveFilter"
        v-model:keyword="keyword"
        v-model:camp="campSelect"
        v-model:race="raceSelect"
        v-model:status="statusSelect"
        class="shrink-0 border-b px-3 py-2"
        @reset="resetFilters"
      />

      <div class="min-h-0 flex-1 overflow-hidden">
        <RoleTable
          ref="tableRef"
          :list="pagedList"
          :is-loading="isLoading"
          :has-active-filter="hasActiveFilter"
          :visible-column-keys="visibleColumnKeys"
          :time-format="timeFormat"
          class="text-left"
          @open="openDetail"
          @edit="openEdit"
          @delete="openDelete"
          @reset="resetFilters"
        />
      </div>

      <RoleFooterBar
        v-model:page="page"
        v-model:page-size="pageSize"
        :filtered-count="filteredList.length"
        :all-count="roleList.length"
        :has-active-filter="hasActiveFilter"
        :page-count="pageCount"
      />
    </div>

    <!-- 移动端筛选：顶部半屏滑入，单列纵排，关闭保留已选条件 -->
    <MobileDrawer v-if="isMobile" v-model:open="filterOpen" title="筛选" direction="up" :overlay-blur="false" overlay-class="bg-transparent">
      <div class="p-4">
        <RoleFilterPanel
          v-model:keyword="keyword"
          v-model:camp="campSelect"
          v-model:race="raceSelect"
          v-model:status="statusSelect"
          :camp-options="campOptions"
          :race-options="raceOptions"
          :status-options="statusOptions"
          stacked
          inline-control
        />
      </div>
    </MobileDrawer>

    <!-- 桌面端筛选：右侧滑入面板(非全屏)，与移动端共用同一组筛选条件 -->
    <Sheet v-else v-model:open="filterOpen">
      <SheetContent side="right" class="gap-0 p-0 sm:max-w-md" show-close-button :overlay-blur="false" overlay-class="bg-transparent">
        <SheetHeader class="border-b p-4">
          <SheetTitle>筛选</SheetTitle>
        </SheetHeader>
        <div class="min-h-0 flex-1 overflow-y-auto p-4">
          <RoleFilterPanel
            v-model:keyword="keyword"
            v-model:camp="campSelect"
            v-model:race="raceSelect"
            v-model:status="statusSelect"
            :camp-options="campOptions"
            :race-options="raceOptions"
            :status-options="statusOptions"
            stacked
          />
        </div>
      </SheetContent>
    </Sheet>

    <!-- 新增角色抽屉(编辑统一走详情抽屉的编辑态) -->
    <RoleFormSheet
      v-model:open="sheetOpen"
      :is-submitting="isSubmitting"
      :camp-options="campOptions"
      :race-options="raceOptions"
      @create="handleCreate"
    />

    <!-- 角色详情抽屉 -->
    <RoleDetailSheet
      v-model:open="detailOpen"
      :role="detailRole"
      :is-submitting="isSubmitting"
      :camp-options="campOptions"
      :race-options="raceOptions"
      :time-format="timeFormat"
      :edit-on-open="detailEditOnOpen"
      @update="handleDetailUpdate"
      @delete="openDelete"
    />

    <!-- 删除确认 -->
    <RoleDeleteDialog v-model:open="deleteOpen" :role="deletingRole" :is-submitting="isSubmitting" @confirm="handleDelete" />
  </div>
</template>
