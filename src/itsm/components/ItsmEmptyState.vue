<script setup>
/**
 * @author： 魏阳阳
 * @desc：ITSM 拓扑模块 - 统一空数据占位（图标 + 标题 + 描述）
 * @date： 2026-11-23
 */
defineProps({
  // 图标类型：topology 拓扑图标 / table 明细表图标
  icon: { type: String, default: 'topology' },
  title: { type: String, default: '暂无数据' },
  description: { type: String, default: '' },
})
</script>

<template>
  <div class="itsm-empty-state" role="status">
    <div class="itsm-empty-illustration">
      <!-- 拓扑空态：节点 + 虚线连接，表达“暂无访问关系” -->
      <svg v-if="icon === 'topology'" viewBox="0 0 64 64" fill="none" aria-hidden="true">
        <circle cx="32" cy="32" r="27" fill="#f8fafc" stroke="#e2e8f0" stroke-width="1.4" stroke-dasharray="4 4" />
        <path d="M22 22 L29 41" stroke="#cbd5e1" stroke-width="1.6" stroke-dasharray="4 3" />
        <path d="M42 22 L35 41" stroke="#cbd5e1" stroke-width="1.6" stroke-dasharray="4 3" />
        <path d="M22 20 H42" stroke="#cbd5e1" stroke-width="1.6" stroke-dasharray="4 3" />
        <circle cx="18" cy="20" r="5" fill="#ffffff" stroke="#94a3b8" stroke-width="1.6" />
        <circle cx="46" cy="20" r="5" fill="#ffffff" stroke="#94a3b8" stroke-width="1.6" />
        <circle cx="32" cy="46" r="5" fill="#ffffff" stroke="#94a3b8" stroke-width="1.6" />
      </svg>

      <!-- 明细表空态：空文档 + 文本行 -->
      <svg v-else viewBox="0 0 64 64" fill="none" aria-hidden="true">
        <circle cx="32" cy="32" r="27" fill="#f8fafc" stroke="#e2e8f0" stroke-width="1.4" stroke-dasharray="4 4" />
        <rect x="19" y="15" width="26" height="34" rx="4" fill="#ffffff" stroke="#94a3b8" stroke-width="1.6" />
        <path d="M25 25h14M25 31h14M25 37h8" stroke="#cbd5e1" stroke-width="1.8" stroke-linecap="round" />
      </svg>
    </div>
    <span class="itsm-empty-title">{{ title }}</span>
    <span v-if="description" class="itsm-empty-desc">{{ description }}</span>
  </div>
</template>

<style scoped>
.itsm-empty-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 8px 16px;
  text-align: center;
  user-select: none;
}

.itsm-empty-illustration {
  width: 72px;
  height: 72px;
  margin-bottom: 2px;
  flex-shrink: 0;
}

.itsm-empty-illustration svg {
  display: block;
  width: 100%;
  height: 100%;
}

.itsm-empty-title {
  font-size: 14px;
  font-weight: 600;
  color: #606266;
  line-height: 1.4;
}

.itsm-empty-desc {
  font-size: 12px;
  color: #909399;
  line-height: 1.6;
  max-width: 320px;
}
</style>
