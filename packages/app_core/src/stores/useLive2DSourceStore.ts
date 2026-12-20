import { defineStore } from "pinia"

import type { Live2DSource, Live2DSourceRef } from "@app/core/adapters/live2d"

const DEFAULT_SOURCE: Live2DSource = {
  id: "myssal/Reverse-1999-CN-Asset@master:live2d/roles",
  owner: "myssal",
  repo: "Reverse-1999-CN-Asset",
  repoName: "Reverse-1999-CN-Asset",
  branch: "master",
  rolesPath: "live2d/roles",
  addedAt: 0,
}

/**
 * 由仓库、分支和角色父级路径生成稳定来源 ID
 * @param source 来源标识信息
 */
export const createLive2DSourceId = (source: Pick<Live2DSourceRef, "owner" | "repo" | "branch" | "rolesPath">) =>
  `${source.owner}/${source.repo}@${source.branch}:${source.rolesPath}`

export const useLive2DSourceStore = defineStore(
  "Live2DSourceStore",
  () => {
    const sources = ref<Live2DSource[]>([DEFAULT_SOURCE])
    const selectedSourceId = ref(DEFAULT_SOURCE.id)

    const selectedSource = computed<Live2DSource | null>(() => {
      const found = sources.value.find((source) => source.id === selectedSourceId.value)
      return found ?? sources.value[0] ?? null
    })

    const selectSource = (sourceId: string) => {
      if (sources.value.some((source) => source.id === sourceId)) selectedSourceId.value = sourceId
    }

    const addSource = (input: Live2DSourceRef) => {
      const id = createLive2DSourceId(input)
      const existing = sources.value.find((source) => source.id === id)
      if (existing) {
        existing.owner = input.owner
        existing.repo = input.repo
        existing.repoName = input.repoName
        existing.branch = input.branch
        existing.rolesPath = input.rolesPath
        selectedSourceId.value = id
        return existing
      }
      const source: Live2DSource = {
        ...input,
        id,
        addedAt: Date.now(),
      }
      sources.value.push(source)
      selectedSourceId.value = id
      return source
    }

    const removeSource = (sourceId: string) => {
      sources.value = sources.value.filter((source) => source.id !== sourceId)
      if (selectedSourceId.value === sourceId) {
        selectedSourceId.value = sources.value[0]?.id ?? ""
      }
    }

    /**
     * 切换指定下载源的分支，并按新分支重新生成来源 ID
     * @param sourceId 当前来源 ID
     * @param branch 新分支名
     * @returns 更新后的来源；来源不存在或分支为空时返回 null
     */
    const switchSourceBranch = (sourceId: string, branch: string) => {
      const nextBranch = branch.trim()
      if (!nextBranch) return null
      const current = sources.value.find((source) => source.id === sourceId)
      if (!current) return null
      if (current.branch === nextBranch) return current
      const nextId = createLive2DSourceId({ ...current, branch: nextBranch })
      const updated: Live2DSource = { ...current, branch: nextBranch, id: nextId }
      const duplicate = sources.value.find((source) => source.id === nextId && source.id !== sourceId)
      sources.value = sources.value
        .filter((source) => !duplicate || source.id !== duplicate.id)
        .map((source) => (source.id === sourceId ? updated : source))
      if (selectedSourceId.value === sourceId || selectedSourceId.value === duplicate?.id) {
        selectedSourceId.value = nextId
      }
      return updated
    }

    return {
      sources,
      selectedSourceId,
      selectedSource,
      selectSource,
      addSource,
      removeSource,
      switchSourceBranch,
    }
  },
  {
    persist: [
      {
        key: "Live2DSourceStore",
        pick: ["sources", "selectedSourceId"],
        storage: localStorage,
      },
    ],
  }
)
