<script setup lang="ts">
import GithubProxySettings from "@app/core/views/settings/components/GithubProxySettings.vue"
import GithubTokenSettings from "@app/core/views/settings/components/GithubTokenSettings.vue"
</script>

<template>
  <div>
    <GithubTokenSettings />
    <GithubProxySettings class="border-t" />
  </div>
</template>
