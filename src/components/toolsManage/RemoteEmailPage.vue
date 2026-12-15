<script setup>
/**
 * @author： 魏阳阳
 * @email： weiyangyang@cinda.com.cn
 * @desc：远程邮件页面（工具管理模块，按邮件补发状态筛选 remote_email 记录，未补发记录可发送邮件补发通知）
 * @date： 2026-12-14 10:00:00
 * @lastModifiedBy： 魏阳阳
 * @lastModifiedTime： 2026-12-14 10:00:00
 */
import { ref, computed, onMounted, onBeforeUnmount, nextTick } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { getRemoteEmailList, sendRemoteEmail } from '@/api/remoteEmailApi'
import { useAuthStore } from '@/stores/authInfoStore.js'

// 当前登录用户（后端按此做数据隔离：非管理员只能查询/操作自己的远程记录）
const authStore = useAuthStore()
// 容错：store 尚未恢复时回退到 sessionStorage 中的登录用户名
function currentUsername() {
  return authStore.user || sessionStorage.getItem('user') || ''
}

// 邮件补发状态取值与下拉选项（默认只看未补发）
const EMAIL_UNSENT = '未补发'
const EMAIL_SENT = '已补发'
const EMAIL_STATUS_OPTIONS = [EMAIL_UNSENT, EMAIL_SENT]
// 表格固定每页 20 行（与后端分页参数保持一致）
const PAGE_SIZE = 20
// 查询按钮防抖时长（毫秒）：连续点击只在最后一次停顿后发起请求
const QUERY_DEBOUNCE_MS = 300

// 邮件状态筛选条件（默认未补发）
const emailStatus = ref(EMAIL_UNSENT)
// 日期筛选条件（YYYY-MM-DD，空串表示不限日期）
const recordDate = ref('')
// 当前是否为「已补发」视图（决定末列表头为发送时间还是操作）
const isSentView = computed(() => emailStatus.value === EMAIL_SENT)
// 表格数据与分页信息（由后端分页返回）
const tableData = ref([])
const total = ref(0)
const page = ref(1)
// 列表加载状态与正在发送邮件的行ID（发送期间禁止重复点击）
const loading = ref(false)
const sendingId = ref(null)
// 表格容器引用与动态最大高度（保证页面不滚动、滚动条在表格内部）
const tableWrapperRef = ref(null)
const tableMaxHeight = ref(0)
let tableResizeObserver = null
// 请求序号：筛选或翻页快速变化时丢弃过期响应，防止旧数据覆盖新结果
let requestSeq = 0
// 查询按钮防抖定时器
let queryTimer = null

// 从后端按当前筛选条件与页码加载远程邮件列表
async function loadList() {
  const currentSeq = ++requestSeq
  loading.value = true
  try {
    const res = await getRemoteEmailList({
      username: currentUsername(),
      email: emailStatus.value || '',
      record_date: recordDate.value || '',
      page: page.value,
      page_size: PAGE_SIZE,
    })
    if (currentSeq !== requestSeq) return
    if (res?.code !== 200) {
      tableData.value = []
      total.value = 0
      ElMessage.error(res?.message || '远程邮件列表加载失败')
      return
    }
    tableData.value = res?.data?.list || []
    total.value = Number(res?.data?.total || 0)
    // 当前页超出总页数（如本页最后一条发送后不再属于该状态）时回退到最后一页
    const maxPage = Math.max(1, Math.ceil(total.value / PAGE_SIZE))
    if (page.value > maxPage) {
      page.value = maxPage
      await loadList()
    }
  } catch (e) {
    if (currentSeq === requestSeq) {
      tableData.value = []
      total.value = 0
      ElMessage.error('远程邮件列表加载失败：' + (e.message || '未知错误'))
    }
  } finally {
    if (currentSeq === requestSeq) {
      loading.value = false
    }
  }
}

// 邮件状态切换：条件变化后回到第一页重新查询
async function handleStatusChange() {
  page.value = 1
  await loadList()
}

// 日期选择/清空：条件变化后回到第一页重新查询
async function handleDateChange() {
  page.value = 1
  await loadList()
}

// 查询按钮：防抖 300ms，连续点击只在最后一次停顿后从第一页重新查询
function handleQuery() {
  if (queryTimer) clearTimeout(queryTimer)
  queryTimer = setTimeout(() => {
    queryTimer = null
    if (loading.value) return
    page.value = 1
    loadList()
  }, QUERY_DEBOUNCE_MS)
}

// 翻页
async function handlePageChange(targetPage) {
  if (targetPage === page.value || loading.value) return
  page.value = targetPage
  await loadList()
}

// 发送邮件：上送记录 id，后端按主键将 email 置为已补发（成功 data.status = 'success'，失败 data.status = false）
async function handleSendEmail(row) {
  if (sendingId.value || row.email !== EMAIL_UNSENT) return
  try {
    await ElMessageBox.confirm(
      `确认向「${row.apply_user || '该申请用户'}」发送邮件补发通知？发送后该记录状态将变为已补发。`,
      '发送邮件确认',
      {
        confirmButtonText: '确认发送',
        cancelButtonText: '取消',
        type: 'warning',
        customClass: 'remote-email-confirm',
        // 不显示右上角关闭按钮，统一由底部按钮操作
        showClose: false,
      }
    )
  } catch {
    return
  }
  sendingId.value = row.id
  try {
    // 上送当前用户 + 该行字段（除 remote_id 外）+ id，后端以 id 为定位依据并校验数据归属
    const res = await sendRemoteEmail({
      username: currentUsername(),
      id: row.id,
      apply_user: row.apply_user,
      apply_user_username: row.apply_user_username,
      reason: row.reason,
      start_time: row.start_time,
      end_time: row.end_time,
      email: row.email,
      approver: row.approver,
      approver_username: row.approver_username,
    })
    if (res?.code === 200 && res?.data?.status === 'success') {
      ElMessage.success('邮件发送成功')
      await loadList()
    } else {
      ElMessage.error(res?.message || '邮件发送失败')
    }
  } catch (e) {
    ElMessage.error('邮件发送失败：' + (e.message || '未知错误'))
  } finally {
    sendingId.value = null
  }
}

onMounted(async () => {
  await nextTick()
  // 监听表格容器高度变化，动态计算表格最大高度（列表在表格内部滚动）
  if (tableWrapperRef.value) {
    const updateTableHeight = () => {
      if (tableWrapperRef.value) {
        tableMaxHeight.value = tableWrapperRef.value.clientHeight
      }
    }
    updateTableHeight()
    tableResizeObserver = new ResizeObserver(updateTableHeight)
    tableResizeObserver.observe(tableWrapperRef.value)
  }
  await loadList()
})

onBeforeUnmount(() => {
  if (queryTimer) {
    clearTimeout(queryTimer)
    queryTimer = null
  }
  if (tableResizeObserver) {
    tableResizeObserver.disconnect()
    tableResizeObserver = null
  }
})
</script>

<template>
  <div class="remote-email-page">
    <!-- 页面头部：标题 + 邮件状态筛选 -->
    <div class="page-header">
      <div class="page-header-left">
        <div class="page-header-icon">
          <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <rect x="2" y="4" width="20" height="16" rx="2" ry="2" />
            <polyline points="22,6 12,13 2,6" />
          </svg>
        </div>
        <div class="page-header-text">
          <span class="page-title">远程邮件</span>
          <span class="page-subtitle">远程申请记录的邮件补发状态管理与发送</span>
        </div>
      </div>
      <div class="page-header-right">
        <span class="filter-label">邮件状态</span>
        <el-select
          v-model="emailStatus"
          class="email-select"
          size="small"
          :disabled="loading"
          placeholder="请选择"
          popper-class="remote-email-select-popper"
          @change="handleStatusChange"
        >
          <el-option v-for="status in EMAIL_STATUS_OPTIONS" :key="status" :label="status" :value="status" />
        </el-select>
        <span class="filter-label">日期</span>
        <el-date-picker
          v-model="recordDate"
          class="date-picker"
          type="date"
          size="small"
          value-format="YYYY-MM-DD"
          format="YYYY-MM-DD"
          placeholder="选择日期"
          popper-class="remote-email-date-popper"
          :disabled="loading"
          clearable
          @change="handleDateChange"
        />
        <!-- 筛选条件与查询按钮之间的分隔竖线 -->
        <span class="filter-divider"></span>
        <el-button class="query-btn" :disabled="loading" @click="handleQuery">
          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>&nbsp;查询
        </el-button>
      </div>
    </div>

    <!-- 远程邮件列表 -->
    <el-card shadow="never" class="detail-card" v-loading="loading" element-loading-text="数据加载中...">
      <template #header>
        <div class="card-header">
          <span class="section-title">远程邮件列表</span>
          <span class="section-extra">共 {{ total }} 条记录，每页 {{ PAGE_SIZE }} 条（未补发记录可发送邮件补发通知）</span>
        </div>
      </template>
      <div ref="tableWrapperRef" class="table-wrapper">
        <el-table
          :data="tableData"
          border
          row-key="id"
          :max-height="tableMaxHeight"
          empty-text="当前筛选条件下暂无远程邮件记录"
          :header-cell-style="{ background: '#f5f7fa', color: '#303133', fontWeight: '600' }"
        >
          <el-table-column label="序号" width="70" align="center">
            <template #default="{ $index }">{{ (page - 1) * PAGE_SIZE + $index + 1 }}</template>
          </el-table-column>

          <el-table-column prop="record_date" label="日期" width="120" align="center">
            <template #default="{ row }">
              <el-tag v-if="row.record_date" effect="light" disable-transitions class="date-tag">{{ row.record_date }}</el-tag>
              <span v-else class="cell-empty">-</span>
            </template>
          </el-table-column>

          <el-table-column prop="apply_user" label="申请用户" width="100" align="center">
            <template #default="{ row }">
              <el-tag v-if="row.apply_user" effect="light" disable-transitions class="user-tag">{{ row.apply_user }}</el-tag>
              <span v-else class="cell-empty">-</span>
            </template>
          </el-table-column>

          <el-table-column prop="reason" label="使用缘由" min-width="240" align="center" show-overflow-tooltip />

          <el-table-column prop="start_time" label="开始时间" width="120" align="center" show-overflow-tooltip />

          <el-table-column prop="end_time" label="结束时间" width="120" align="center" show-overflow-tooltip />

          <el-table-column prop="approver" label="审批人" width="100" align="center">
            <template #default="{ row }">
              <el-tag v-if="row.approver" effect="light" disable-transitions class="approver-tag">{{ row.approver }}</el-tag>
              <span v-else class="cell-empty">-</span>
            </template>
          </el-table-column>

          <el-table-column label="邮件" width="110" align="center">
            <template #default="{ row }">
              <el-tag
                :type="row.email === EMAIL_SENT ? 'success' : 'warning'"
                effect="light"
                disable-transitions
                :class="row.email === EMAIL_SENT ? 'sent-tag' : 'unsent-tag'"
              >
                {{ row.email || EMAIL_UNSENT }}
              </el-tag>
            </template>
          </el-table-column>

          <!-- 末列固定宽 170（两种视图一致），避免切换邮件状态时列宽变化引起跳动 -->
          <el-table-column :label="isSentView ? '发送时间' : '操作'" width="170" align="center">
            <template #default="{ row }">
              <!-- 已补发：展示记录修改时间（即点击发送邮件时的发送时间） -->
              <span v-if="row.email === EMAIL_SENT" class="send-time">{{ row.updated_at || '-' }}</span>
              <el-button
                v-else
                class="send-btn"
                :loading="sendingId === row.id"
                :disabled="sendingId !== null"
                @click="handleSendEmail(row)"
              >
                发送邮件
              </el-button>
            </template>
          </el-table-column>
        </el-table>
      </div>
      <div class="pagination-bar">
        <el-pagination
          :current-page="page"
          :page-size="PAGE_SIZE"
          :total="total"
          layout="total, prev, pager, next, jumper"
          background
          small
          @current-change="handlePageChange"
        />
      </div>
    </el-card>
  </div>
</template>

<style scoped>
.remote-email-page {
  width: 100%;
  height: 100%;
  display: flex;
  flex-direction: column;
  gap: 12px;
  box-sizing: border-box;
  overflow: hidden;
  /* 背景与内边距统一交由外层布局 el-main 提供，此处不再另设 */
  background: transparent;
  user-select: none;
  /* 主题变量：使下拉、分页等 Element Plus 控件继承页面蓝紫主色 */
  --el-color-primary: #5b7fff;
  --el-color-primary-light-3: #8da4ff;
  --el-color-primary-light-5: #aebeff;
  --el-color-primary-light-7: #cfd8ff;
  --el-color-primary-light-8: #dfe5ff;
  --el-color-primary-light-9: #eef2ff;
  --el-color-primary-dark-2: #4a68e0;
}

/* ==================== 页面头部 ==================== */
.page-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-shrink: 0;
  background: #fff;
  border-radius: 12px;
  padding: 16px 20px;
  box-shadow: 0 1px 4px rgba(15, 23, 42, 0.06);
}

.page-header-left {
  display: flex;
  align-items: center;
  gap: 14px;
  min-width: 0;
}

.page-header-icon {
  width: 44px;
  height: 44px;
  border-radius: 12px;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  background: linear-gradient(135deg, #5b7fff 0%, #764ba2 100%);
  box-shadow: 0 4px 12px rgba(91, 127, 255, 0.3);
}

.page-header-text {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.page-title {
  font-size: 17px;
  font-weight: 700;
  color: #303133;
  line-height: 1.4;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.page-subtitle {
  font-size: 12px;
  color: #909399;
  line-height: 1.4;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.page-header-right {
  display: flex;
  align-items: center;
  gap: 10px;
}

.filter-label {
  font-size: 13px;
  color: #606266;
  white-space: nowrap;
}

/* 邮件状态下拉 / 日期筛选的尺寸与描边统一写在文件末尾的【非 scoped】样式块中：
   el-select 与 el-date-picker 内部是多根渲染（输入框 + teleport 面板），
   scoped 的属性选择器不一定能命中组件根节点，会导致宽度/高度规则失效（日期框仍为 EP 默认 220px）。
   非 scoped 块内用 .remote-email-page .page-header-right 前缀限定，既保证命中又不会外溢到其他页面 */

/* 筛选条件与查询按钮之间的分隔竖线 */
.filter-divider {
  width: 1px;
  height: 18px;
  flex-shrink: 0;
  margin: 0 2px;
  background: #e2e8f4;
  border-radius: 1px;
}

.query-btn {
  height: 28px;
  padding: 0 14px;
  border-radius: 8px !important;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  font-size: 12px;
  font-weight: 500;
  border: none;
  color: #fff;
  background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
  transition: all 0.25s ease;
}

.query-btn:hover {
  transform: translateY(-1px);
  box-shadow: 0 4px 14px rgba(102, 126, 234, 0.4);
}

/* 加载中：按钮保持原宽度不变，禁用点击并降低透明度 */
.el-button.query-btn.is-disabled,
.el-button.query-btn.is-disabled:hover {
  background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
  color: #fff;
  opacity: 0.65;
  cursor: not-allowed;
  transform: none;
  box-shadow: none;
}

/* ==================== 列表卡片 ==================== */
.detail-card {
  border-radius: 12px;
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.detail-card :deep(.el-card__header) {
  padding: 12px 18px;
  border-bottom: 1px solid #f0f2f5;
}

.detail-card :deep(.el-card__body) {
  flex: 1;
  min-height: 0;
  padding: 14px 18px;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.card-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.section-title {
  font-size: 14px;
  font-weight: 600;
  color: #303133;
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

/* 宽度变化时卡片头部说明文字保持单行（超出省略），避免换行导致卡片高度变化 */
.section-extra {
  font-size: 12px;
  color: #909399;
  min-width: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.table-wrapper {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
}

/* 发送时间（已补发记录的 updated_at，即点击发送邮件时的时间） */
.send-time {
  font-size: 12px;
  color: #606266;
  font-variant-numeric: tabular-nums;
}

/* 发送邮件按钮：与页面主色一致的蓝紫渐变（22px 高，与标签同高，避免行高跳动） */
.send-btn {
  height: 22px;
  padding: 0 10px;
  border-radius: 6px !important;
  font-size: 12px;
  font-weight: 500;
  border: none;
  color: #fff;
  background: linear-gradient(135deg, #5b7fff 0%, #764ba2 100%);
  box-shadow: 0 2px 6px rgba(91, 127, 255, 0.28);
  transition: box-shadow 0.25s ease;
}

.send-btn:hover {
  box-shadow: 0 4px 12px rgba(91, 127, 255, 0.42);
}

.send-btn.is-loading {
  box-shadow: none;
}

/* ==================== 单元格标签（柔和立体感，不遮文字） ==================== */
/* 高光仅铺在上半部且置于文字下层（文字 z-index 提升），渐变与投影整体收敛 */
.remote-email-page :deep(.el-tag) {
  position: relative;
  box-sizing: border-box;
  height: 24px;
  padding: 0 10px;
  font-size: 12px;
  font-weight: 600;
  line-height: 21px;
  border: 1px solid transparent;
  border-bottom-width: 2px;
  border-radius: 7px;
  overflow: hidden;
  max-width: 100%;
  text-shadow: none;
}

/* 顶部微高光（强度大幅收敛，且不遮挡文字） */
.remote-email-page :deep(.el-tag::before) {
  content: '';
  position: absolute;
  top: 1px;
  left: 1px;
  right: 1px;
  height: 40%;
  border-radius: 6px 6px 0 0;
  background: linear-gradient(180deg, rgba(255, 255, 255, 0.4) 0%, rgba(255, 255, 255, 0) 100%);
  pointer-events: none;
  z-index: 0;
}

/* 文字置于高光之上，保证清晰度 */
.remote-email-page :deep(.el-tag .el-tag__content) {
  position: relative;
  z-index: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 日期：银蓝灰 */
.remote-email-page .date-tag {
  color: #3a465b;
  border-color: #cbd5e3;
  border-bottom-color: #b6c3d6;
  background: linear-gradient(180deg, #ffffff 0%, #e2e8f1 100%);
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.7),
    0 1px 2px rgba(63, 75, 97, 0.16);
}

/* 申请用户：主题蓝 */
.remote-email-page .user-tag {
  color: #1f43b8;
  border-color: #b6c9f5;
  border-bottom-color: #94b0ee;
  background: linear-gradient(180deg, #f8fbff 0%, #d6e2fd 100%);
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.7),
    0 1px 2px rgba(47, 82, 208, 0.18);
}

/* 审批人：主题紫 */
.remote-email-page .approver-tag {
  color: #5a2f92;
  border-color: #d5c1f0;
  border-bottom-color: #bda2e6;
  background: linear-gradient(180deg, #fbf7ff 0%, #e9dcfb 100%);
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.7),
    0 1px 2px rgba(104, 63, 163, 0.18);
}

/* 未补发：琥珀金 */
.remote-email-page .unsent-tag {
  color: #8a5405;
  border-color: #eecd94;
  border-bottom-color: #dfb56b;
  background: linear-gradient(180deg, #fffdf7 0%, #ffebca 100%);
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.7),
    0 1px 2px rgba(196, 128, 20, 0.18);
}

/* 已补发：云杉绿 */
.remote-email-page .sent-tag {
  color: #0a6a47;
  border-color: #b0ddc7;
  border-bottom-color: #8fcbaf;
  background: linear-gradient(180deg, #f7fefa 0%, #d5f0e2 100%);
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.7),
    0 1px 2px rgba(16, 133, 90, 0.18);
}

/* 空值占位 */
.cell-empty {
  font-size: 12px;
  color: #c0c4cc;
}

/* ==================== 分页（样式跟随页面蓝紫主题） ==================== */
.pagination-bar {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  padding-top: 12px;
}

.pagination-bar :deep(.el-pagination) {
  --el-pagination-button-bg-color: #f5f7fa;
  --el-pagination-hover-color: #5b7fff;
  --el-pagination-text-color: #606266;
  --el-pagination-button-color: #606266;
  font-size: 12px;
}

.pagination-bar :deep(.el-pagination__total),
.pagination-bar :deep(.el-pagination__jump) {
  font-size: 12px;
  color: #909399;
}

/* 页码：圆角浅灰底，悬停切换为浅蓝 */
.pagination-bar :deep(.el-pager li) {
  min-width: 28px;
  height: 28px;
  line-height: 28px;
  border-radius: 6px;
  font-size: 12px;
  color: #606266;
  background: #f5f7fa;
  transition: all 0.2s ease;
}

.pagination-bar :deep(.el-pager li:hover) {
  color: #5b7fff;
  background: #eef2ff;
}

/* 当前页：蓝紫渐变底 + 白字 + 主题投影 */
.pagination-bar :deep(.el-pager li.is-active) {
  color: #fff;
  font-weight: 600;
  background: linear-gradient(135deg, #5b7fff 0%, #764ba2 100%);
  box-shadow: 0 2px 6px rgba(91, 127, 255, 0.32);
}

/* 上一页 / 下一页：与页码同尺寸圆角，禁用态降饱和 */
.pagination-bar :deep(.btn-prev),
.pagination-bar :deep(.btn-next) {
  width: 28px;
  height: 28px;
  border-radius: 6px;
  color: #606266;
  background: #f5f7fa;
  transition: all 0.2s ease;
}

.pagination-bar :deep(.btn-prev:hover),
.pagination-bar :deep(.btn-next:hover) {
  color: #5b7fff;
  background: #eef2ff;
}

.pagination-bar :deep(.btn-prev:disabled),
.pagination-bar :deep(.btn-next:disabled) {
  color: #c0c4cc;
  background: #f7f8fa;
}

/* 跳页输入框：圆角与聚焦描边跟随主题 */
.pagination-bar :deep(.el-pagination__editor .el-input__wrapper) {
  border-radius: 6px;
  box-shadow: 0 0 0 1px #dcdfe6 inset;
}

.pagination-bar :deep(.el-pagination__editor .el-input__wrapper.is-focus) {
  box-shadow: 0 0 0 1px #5b7fff inset;
}
</style>

<style>
/* 右上角「邮件状态」下拉面板挂载在 body 下（不受 scoped 影响），单独按页面主题控制 */
.remote-email-select-popper {
  --el-color-primary: #5b7fff;
}

.remote-email-select-popper .el-select-dropdown__item {
  font-size: 12px;
}

.remote-email-select-popper .el-select-dropdown__item.is-hovering {
  background-color: #eef2ff;
}

.remote-email-select-popper .el-select-dropdown__item.is-selected {
  color: #5b7fff;
  font-weight: 600;
}

/* 日期面板同样按页面主题着色（日历挂载在 body 下，需非 scoped 样式） */
.remote-email-date-popper {
  --el-color-primary: #5b7fff;
  --el-color-primary-light-5: #aebeff;
  --el-color-primary-light-9: #eef2ff;
}

/* ==================== 头部筛选控件（非 scoped） ==================== */
/* el-select / el-date-picker 为多根渲染，scoped 属性不一定落到组件根元素，
   这里用页面唯一类 .remote-email-page 作为作用域，确保尺寸与主题样式一定能命中 */

/* 邮件状态下拉：宽 108px / 高 28px，描边与聚焦态跟随页面蓝紫主题 */
.remote-email-page .page-header-right .email-select {
  width: 100px;
}

.remote-email-page .page-header-right .email-select .el-select__wrapper {
  min-height: 28px;
  padding: 0 8px;
  font-size: 12px;
  border-radius: 6px;
  box-shadow: 0 0 0 1px #d6ddf0 inset;
  transition: box-shadow 0.2s ease, background-color 0.2s ease;
}

.remote-email-page .page-header-right .email-select .el-select__wrapper.is-hovering:not(.is-focused) {
  box-shadow: 0 0 0 1px #b9c6ff inset;
}

.remote-email-page .page-header-right .email-select .el-select__wrapper.is-focused {
  background: #f5f8ff;
  box-shadow: 0 0 0 1px #5b7fff inset;
}

/* 未选择时占位提示文本水平居中（placeholder 为绝对定位元素，需用 text-align 控制） */
.remote-email-page .page-header-right .email-select .el-select__placeholder {
  text-align: center;
}

/* 选中值同样居中，与右侧箭头保持平衡 */
.remote-email-page .page-header-right .email-select .el-select__selected-item {
  justify-content: center;
}

/* 下拉箭头与日期图标同色（蓝灰），保持头部件视觉统一 */
.remote-email-page .page-header-right .email-select .el-select__caret {
  color: #8f9dc0;
}

/* 日期筛选：宽 90px，隐藏日历图标，仅保留日期文本（绕过 EP 默认 220px） */
.remote-email-page .page-header-right .date-picker {
  width: 120px;
  height: 28px;
}

/* 隐藏日历前缀图标，腾出宽度给日期文本（与项目内其他日期选择器一致） */
.remote-email-page .page-header-right .date-picker .el-input__prefix {
  display: none;
}

.remote-email-page .page-header-right .date-picker .el-input__wrapper {
  height: 28px;
  min-height: 28px;
  padding: 0 4px;
  font-size: 12px;
  border-radius: 6px;
  box-shadow: 0 0 0 1px #d6ddf0 inset;
  transition: box-shadow 0.2s ease, background-color 0.2s ease;
}

.remote-email-page .page-header-right .date-picker .el-input__wrapper:hover {
  box-shadow: 0 0 0 1px #b9c6ff inset;
}

.remote-email-page .page-header-right .date-picker .el-input__wrapper.is-focus {
  background: #f5f8ff;
  box-shadow: 0 0 0 1px #5b7fff inset;
}

/* 日期文本居中，字符间距略收紧，保证 90px 宽度内完整显示 */
.remote-email-page .page-header-right .date-picker .el-input__inner {
  height: 26px;
  line-height: 26px;
  font-size: 12px;
  letter-spacing: -0.1px;
  text-align: center;
}

/* 清除图标：跟随主题的蓝灰色，尺寸缩小避免挤占日期文本 */
.remote-email-page .page-header-right .date-picker .el-input__suffix-inner {
  font-size: 12px;
  color: #8f9dc0;
}

/* ==================== 发送邮件确认框（挂载在 body 下，需非 scoped 样式） ==================== */
.remote-email-confirm {
  border-radius: 12px;
  padding: 18px 20px 16px;
  box-shadow: 0 12px 32px rgba(15, 23, 42, 0.16);
  --el-color-primary: #5b7fff;
}

.remote-email-confirm .el-message-box__header {
  padding-bottom: 12px;
}

.remote-email-confirm .el-message-box__title {
  font-size: 15px;
  font-weight: 600;
  color: #303133;
}

/* 右上角关闭按钮已隐藏（showClose: false） */

.remote-email-confirm .el-message-box__content {
  padding: 0;
}

.remote-email-confirm .el-message-box__message p {
  font-size: 13px;
  line-height: 1.75;
  color: #606266;
}

/* 提示图标：与页面「未补发」金色标签同色系 */
.remote-email-confirm .el-message-box__status.el-message-box-icon--warning {
  color: #e8ab48;
  font-size: 20px;
}

.remote-email-confirm .el-message-box__btns {
  padding-top: 18px;
  gap: 10px;
}

/* 确认发送：页面蓝紫渐变主按钮 */
.remote-email-confirm .el-message-box__btns .el-button--primary {
  height: 30px;
  padding: 0 16px;
  border: none;
  border-radius: 8px;
  font-size: 13px;
  font-weight: 500;
  color: #fff;
  background: linear-gradient(135deg, #5b7fff 0%, #764ba2 100%);
  box-shadow: 0 2px 6px rgba(91, 127, 255, 0.28);
  transition: all 0.25s ease;
}

.remote-email-confirm .el-message-box__btns .el-button--primary:hover {
  transform: translateY(-1px);
  box-shadow: 0 4px 12px rgba(91, 127, 255, 0.42);
}

/* 自动聚焦时的默认描边改为柔和主题光晕 */
.remote-email-confirm .el-message-box__btns .el-button--primary:focus-visible {
  outline: 1px solid rgba(91, 127, 255, 0.28);
  outline-offset: 3px;
}

/* 取消：白底描边，悬停切主题色 */
.remote-email-confirm .el-message-box__btns .el-button:not(.el-button--primary) {
  height: 30px;
  padding: 0 16px;
  border-radius: 8px;
  font-size: 13px;
  color: #606266;
  background: #fff;
  border: 1px solid #dcdfe6;
  transition: all 0.25s ease;
}

.remote-email-confirm .el-message-box__btns .el-button:not(.el-button--primary):hover {
  color: #5b7fff;
  border-color: #5b7fff;
  background: #f5f8ff;
}
</style>
