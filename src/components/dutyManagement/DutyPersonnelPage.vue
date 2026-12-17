<script setup>
/**
 * @author： 魏阳阳
 * @email： weiyangyang@cinda.com.cn
 * @desc： 值班人员管理页面（值班管理模块，维护 duty_personnel 表人员的新增、修改、启停用）
 * @date： 2026-12-17
 * @lastModifiedBy： 魏阳阳
 * @lastModifiedTime： 2026-12-17
 */
import { ref, reactive, computed, onMounted, onBeforeUnmount, nextTick } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { Plus, Search, User, QuestionFilled } from '@element-plus/icons-vue'
import {
  getDutyPersonnelList,
  getDutyPersonnelNextSort,
  getDutyPersonnelGroupSortOptions,
  addDutyPersonnel,
  updateDutyPersonnel,
  toggleDutyPersonnelStatus,
} from '@/api/dutyPersonnelApi'
import { usePermissionStore } from '@/stores/permissionStore.js'
import { useAuthStore } from '@/stores/authInfoStore.js'

const permissionStore = usePermissionStore()
const authStore = useAuthStore()

// 当前操作人（域账号）：用于后端记录 created_by / updated_by
function currentOperator() {
  return authStore.user || sessionStorage.getItem('user') || ''
}

// 人员类型选项（与 duty_personnel.personnel_type 取值一致）
const PERSONNEL_TYPE_OPTIONS = [
  { value: 1, label: 'ECC', tagType: 'primary' },
  { value: 2, label: '系统运维', tagType: 'success' },
  { value: 3, label: '网络运维', tagType: 'warning' },
  { value: 4, label: '甲方PM', tagType: 'danger' },
  { value: 5, label: '运维服务台', tagType: 'primary' },
  { value: 6, label: '其他人员', tagType: 'info' },
]
// 运维服务台分组选项（与 duty_personnel.service_group 取值一致，各组标签颜色不同）
const SERVICE_GROUP_OPTIONS = [
  { value: 1, label: '业务组', tagType: 'primary' },
  { value: 2, label: '财务组', tagType: 'success' },
  { value: 3, label: '办公组', tagType: 'warning' },
]
const PERSONNEL_TYPE_MAP = Object.fromEntries(PERSONNEL_TYPE_OPTIONS.map((o) => [o.value, o]))
const SERVICE_GROUP_MAP = Object.fromEntries(SERVICE_GROUP_OPTIONS.map((o) => [o.value, o]))
const PAGE_SIZES = [10, 20, 50, 100]

const getTypeMeta = (value) => PERSONNEL_TYPE_MAP[value] || { label: `类型${value}`, tagType: 'info' }
const getServiceGroupLabel = (value) => SERVICE_GROUP_MAP[value]?.label || '—'
const getServiceGroupTagType = (value) => SERVICE_GROUP_MAP[value]?.tagType || 'info'

// ============ 列表查询 ============
// 字段逻辑说明弹窗
const helpVisible = ref(false)
const loading = ref(false)
const tableData = ref([])
const total = ref(0)
const page = ref(1)
const pageSize = ref(20)
const filters = reactive({ keyword: '', personnelType: '', status: '', sortBy: 'typeSort' })

// 表格容器引用与动态最大高度（滚动条在表格内部，表头固定）
const tableWrapperRef = ref(null)
const tableMaxHeight = ref(0)
let tableResizeObserver = null
let requestSeq = 0

const updateTableHeight = () => {
  if (tableWrapperRef.value) {
    const h = tableWrapperRef.value.clientHeight
    if (h > 0) tableMaxHeight.value = h
  }
}

// 按当前筛选条件与页码从后端加载人员列表
const loadList = async () => {
  const seq = ++requestSeq
  loading.value = true
  try {
    const res = await getDutyPersonnelList({
      keyword: filters.keyword.trim(),
      personnelType: filters.personnelType ?? '',
      status: filters.status ?? '',
      sortBy: filters.sortBy,
      page: page.value,
      pageSize: pageSize.value,
    })
    if (seq !== requestSeq) return
    if (res?.code !== 200) {
      tableData.value = []
      total.value = 0
      ElMessage.error(res?.message || '获取值班人员列表失败')
      return
    }
    tableData.value = res?.data?.list || []
    total.value = Number(res?.data?.total || 0)
    // 当前页超出总页数时回退到最后一页
    const maxPage = Math.max(1, Math.ceil(total.value / pageSize.value))
    if (page.value > maxPage) {
      page.value = maxPage
      await loadList()
    }
  } catch (e) {
    if (seq === requestSeq) {
      tableData.value = []
      total.value = 0
      ElMessage.error(e.message || '获取值班人员列表失败')
    }
  } finally {
    if (seq === requestSeq) {
      loading.value = false
    }
  }
}

// 查询：回到第一页重新查询
const handleSearch = () => {
  page.value = 1
  loadList()
}

// 重置筛选条件
const handleReset = () => {
  filters.keyword = ''
  filters.personnelType = ''
  filters.status = ''
  filters.sortBy = 'typeSort'
  page.value = 1
  loadList()
}

// 翻页
const handlePageChange = (targetPage) => {
  if (targetPage === page.value) return
  page.value = targetPage
  loadList()
}

// 切换每页条数
const handlePageSizeChange = (size) => {
  pageSize.value = size
  page.value = 1
  loadList()
}

// ============ 新增 / 编辑弹窗 ============
const dialogVisible = ref(false)
const dialogMode = ref('add') // add-新增，edit-编辑
const submitting = ref(false)
const formRef = ref(null)
// 编辑时保留原状态（状态变更由列表行上的启用/停用按钮控制）
const editingStatus = ref(1)
// 类型内排序可选列表（同类型所有人员含停用占用，停用人员用过的号不可复用；由后端计算）
const sortOptions = ref([])
const sortOptionsLoading = ref(false)
// 组内排序可选列表（同分组所有人员含停用占用；由后端计算）
const groupSortOptions = ref([])
const groupSortOptionsLoading = ref(false)

const form = reactive({
  id: null,
  userCode: '',
  name: '',
  phone: '',
  personnelType: '',
  serviceGroup: '',
  batch: 0,
  sortOrder: null,
  groupSortOrder: 0,
  status: 0,
  remark: '',
})

// 是否具备类型内分组（运维服务台或跑批人员），仅这类人员才显示并维护组内排序
const hasTypeGroup = computed(
  () => form.personnelType === 5 || (form.personnelType === 2 && form.batch === 1)
)

// 服务台分组校验：仅运维服务台（personnelType=5）必填
const validateServiceGroup = (rule, value, callback) => {
  if (form.personnelType === 5 && !value) {
    callback(new Error('请选择服务台分组'))
  } else {
    callback()
  }
}

// 类型内排序校验：必须是当前类型未被同类型人员（含停用）占用的可选号
const validateSortOrder = (rule, value, callback) => {
  if (value === null || value === undefined || value === '') {
    callback(new Error('请设置类型内排序'))
    return
  }
  // 可选号加载中放行，由后端在提交时兜底校验
  if (sortOptionsLoading.value) {
    callback()
    return
  }
  if (!sortOptions.value.includes(Number(value))) {
    callback(new Error('该类型内排序已被同类型人员占用，请更换'))
    return
  }
  callback()
}

// 组内排序校验：字段显示时（运维服务台或系统运维-跑批人员）必填，且不能与同分组人员（含停用）已占用的组内排序重复
const validateGroupSortOrder = (rule, value, callback) => {
  if (!hasTypeGroup.value) {
    callback()
    return
  }
  if (value === null || value === undefined || value === '') {
    callback(new Error('请设置组内排序'))
    return
  }
  if (!Number.isInteger(Number(value)) || Number(value) < 1) {
    callback(new Error('组内排序必须为不小于1的整数'))
    return
  }
  // 可选值加载中/未加载到（如接口异常）放行，由后端在提交时兜底校验
  if (groupSortOptionsLoading.value) {
    callback()
    return
  }
  if (groupSortOptions.value.length && !groupSortOptions.value.includes(Number(value))) {
    callback(new Error('该组内排序已被同分组人员占用，请更换'))
    return
  }
  callback()
}

const formRules = {
  personnelType: [{ required: true, message: '请选择类型', trigger: 'change' }],
  userCode: [
    { required: true, message: '请输入域账号', trigger: 'blur' },
    { pattern: /^[A-Za-z0-9_.-]{1,100}$/, message: '仅允许字母、数字、下划线、点和中划线', trigger: 'blur' },
  ],
  name: [
    { required: true, message: '请输入姓名', trigger: 'blur' },
    { max: 100, message: '姓名长度不能超过100个字符', trigger: 'blur' },
  ],
  phone: [
    { required: true, message: '请输入手机号', trigger: 'blur' },
    { max: 20, message: '手机号长度不能超过20个字符', trigger: 'blur' },
  ],
  remark: [{ max: 500, message: '备注长度不能超过500个字符', trigger: 'blur' }],
  sortOrder: [
    { required: true, message: '请设置类型内排序', trigger: 'change' },
    { validator: validateSortOrder, trigger: 'change' },
  ],
  serviceGroup: [
    { required: true, message: '请选择服务台分组', trigger: 'change' },
    { validator: validateServiceGroup, trigger: 'change' },
  ],
  groupSortOrder: [
    { required: true, message: '请设置组内排序', trigger: 'change' },
    { validator: validateGroupSortOrder, trigger: 'change' },
  ],
}

// 拉取指定人员类型的可选类型内排序（同类型所有人员含停用占用，编辑时排除自身）
const requestSortOptions = async (personnelType, excludeId = null) => {
  sortOptionsLoading.value = true
  try {
    const payload = { personnelType }
    if (excludeId !== null && excludeId !== undefined && excludeId !== '') {
      payload.excludeId = excludeId
    }
    const res = await getDutyPersonnelNextSort(payload)
    if (res?.code !== 200) {
      throw new Error(res?.message || '获取可选排序号失败')
    }
    const data = res?.data || {}
    return {
      nextSortOrder: data.nextSortOrder ?? null,
      availableSortOrders: Array.isArray(data.availableSortOrders) ? data.availableSortOrders : [],
    }
  } finally {
    sortOptionsLoading.value = false
  }
}

// 切换人员类型时清理不相关字段的值与校验提示，并刷新可选排序号/组内排序
// 新增：自动选中该类型自增默认排序号；编辑：原排序号不在新类型可选号中时自动改用自增默认值
const handleTypeChange = async (val) => {
  if (val !== 5) form.serviceGroup = ''
  if (val !== 2) form.batch = 0
  // 不再具备类型内分组时清零组内排序（字段会隐藏）
  if (val !== 5 && !(val === 2 && form.batch === 1)) {
    form.groupSortOrder = 0
    groupSortOptions.value = []
  }
  // 类型变化后按新分组刷新组内排序（未选服务台分组/非跑批时隐藏）
  refreshGroupSortOptions()
  nextTick(() => formRef.value?.clearValidate(['serviceGroup']))
  if (!val) {
    sortOptions.value = []
    return
  }
  const isAdd = dialogMode.value === 'add'
  try {
    const { nextSortOrder, availableSortOrders } = await requestSortOptions(
      val,
      isAdd ? null : form.id
    )
    // 仅当返回值仍对应当前所选类型时回填，避免快速切换类型时旧响应覆盖
    if (form.personnelType !== val) return
    const current = form.sortOrder === null || form.sortOrder === '' ? null : Number(form.sortOrder)
    if (isAdd || current === null || !availableSortOrders.includes(current)) {
      form.sortOrder = nextSortOrder
    }
    sortOptions.value = [...availableSortOrders]
  } catch (e) {
    sortOptions.value = []
    ElMessage.error(e.message || '获取可选排序号失败，请稍后重试')
  }
}

// 类型内排序不可手动输入，值由系统按同类型自增默认值自动填入（切换类型时由 handleTypeChange 刷新）

// 拉取指定分组的可选组内排序（同分组所有人员含停用占用，编辑时排除自身）
const requestGroupSortOptions = async (personnelType, serviceGroup = null, excludeId = null) => {
  groupSortOptionsLoading.value = true
  try {
    const payload = { personnelType }
    if (serviceGroup !== null && serviceGroup !== undefined && serviceGroup !== '') {
      payload.serviceGroup = serviceGroup
    }
    if (excludeId !== null && excludeId !== undefined && excludeId !== '') {
      payload.excludeId = excludeId
    }
    const res = await getDutyPersonnelGroupSortOptions(payload)
    if (res?.code !== 200) {
      throw new Error(res?.message || '获取可选组内排序失败')
    }
    const data = res?.data || {}
    return {
      nextGroupSortOrder: data.nextGroupSortOrder ?? null,
      availableGroupSortOrders: Array.isArray(data.availableGroupSortOrders)
        ? data.availableGroupSortOrders
        : [],
    }
  } finally {
    groupSortOptionsLoading.value = false
  }
}

// 类型/分组/跑批变化后刷新组内排序：新增自动填自增默认值；编辑原值不在新分组可选值中则改用自增默认值
const refreshGroupSortOptions = async () => {
  if (!hasTypeGroup.value) {
    groupSortOptions.value = []
    return
  }
  // 运维服务台未选择服务台分组前暂无默认值
  if (form.personnelType === 5 && !form.serviceGroup) {
    groupSortOptions.value = []
    return
  }
  const isAdd = dialogMode.value === 'add'
  const snapshotType = form.personnelType
  const snapshotGroup = snapshotType === 5 ? form.serviceGroup : 0
  const snapshotBatch = snapshotType === 2 ? form.batch : 0
  try {
    const { nextGroupSortOrder, availableGroupSortOrders } = await requestGroupSortOptions(
      snapshotType,
      snapshotType === 5 ? snapshotGroup : null,
      isAdd ? null : form.id
    )
    // 响应返回时表单上下文已变化则丢弃
    if (
      form.personnelType !== snapshotType ||
      (snapshotType === 5 && form.serviceGroup !== snapshotGroup) ||
      (snapshotType === 2 && form.batch !== snapshotBatch)
    ) {
      return
    }
    const current =
      form.groupSortOrder === null || form.groupSortOrder === '' ? null : Number(form.groupSortOrder)
    if (isAdd || current === null || !availableGroupSortOrders.includes(current)) {
      form.groupSortOrder = nextGroupSortOrder
    }
    groupSortOptions.value = [...availableGroupSortOrders]
    nextTick(() => formRef.value?.clearValidate(['groupSortOrder']))
  } catch (e) {
    groupSortOptions.value = []
    ElMessage.error(e.message || '获取可选组内排序失败，请稍后重试')
  }
}

// 服务台分组变化后刷新组内排序（服务台按分组计算自增默认值）
const handleServiceGroupChange = (val) => {
  if (form.personnelType !== 5) return
  if (!val) {
    groupSortOptions.value = []
    form.groupSortOrder = 0
    return
  }
  refreshGroupSortOptions()
}

// 切换跑批开关：开启后按跑批人员分组刷新组内排序；关闭时清零并隐藏
const handleBatchChange = (val) => {
  if (val === 1) {
    refreshGroupSortOptions()
  } else {
    groupSortOptions.value = []
    form.groupSortOrder = 0
  }
}

// 打开新增弹窗
const openAddDialog = () => {
  dialogMode.value = 'add'
  sortOptions.value = []
  groupSortOptions.value = []
  Object.assign(form, {
    id: null,
    userCode: '',
    name: '',
    phone: '',
    personnelType: '',
    serviceGroup: '',
    batch: 0,
    sortOrder: null,
    groupSortOrder: 0,
    status: 0,
    remark: '',
  })
  dialogVisible.value = true
  nextTick(() => formRef.value?.clearValidate())
}

// 打开编辑弹窗：回填当前行数据并加载可选排序号/组内排序
const openEditDialog = async (row) => {
  dialogMode.value = 'edit'
  editingStatus.value = row.status
  sortOptions.value = []
  groupSortOptions.value = []
  Object.assign(form, {
    id: row.id,
    userCode: row.userCode || '',
    name: row.name || '',
    phone: row.phone || '',
    personnelType: row.personnelType,
    serviceGroup: row.personnelType === 5 ? row.serviceGroup : '',
    batch: row.personnelType === 2 && row.batch === 1 ? 1 : 0,
    sortOrder: row.sortOrder ?? null,
    groupSortOrder: row.groupSortOrder ?? 0,
    remark: row.remark || '',
  })
  dialogVisible.value = true
  nextTick(() => formRef.value?.clearValidate())
  try {
    const { availableSortOrders } = await requestSortOptions(row.personnelType, row.id)
    // 弹窗已切换/关闭时丢弃过期响应
    if (!dialogVisible.value || dialogMode.value !== 'edit' || form.id !== row.id) return
    const options = [...availableSortOrders]
    // 停用人员原排序号若与启用人员重复，保留当前值作为选项以便正常展示与保存
    const current = form.sortOrder === null || form.sortOrder === '' ? null : Number(form.sortOrder)
    if (current !== null && !options.includes(current)) {
      options.push(current)
      options.sort((a, b) => a - b)
    }
    sortOptions.value = options
    nextTick(() => formRef.value?.clearValidate(['sortOrder']))
  } catch (e) {
    ElMessage.error(e.message || '获取可选排序号失败，请稍后重试')
  }
  // 具备类型内分组且有分组信息时，加载组内排序可选值（含停用占用，排除自身）
  if (
    (form.personnelType === 5 && form.serviceGroup) ||
    (form.personnelType === 2 && form.batch === 1)
  ) {
    try {
      const { availableGroupSortOrders } = await requestGroupSortOptions(
        form.personnelType,
        form.personnelType === 5 ? form.serviceGroup : null,
        row.id
      )
      if (!dialogVisible.value || dialogMode.value !== 'edit' || form.id !== row.id) return
      const options = [...availableGroupSortOrders]
      const current =
        form.groupSortOrder === null || form.groupSortOrder === '' ? null : Number(form.groupSortOrder)
      if (current !== null && !options.includes(current)) {
        options.push(current)
        options.sort((a, b) => a - b)
      }
      groupSortOptions.value = options
      nextTick(() => formRef.value?.clearValidate(['groupSortOrder']))
    } catch (e) {
      ElMessage.error(e.message || '获取可选组内排序失败，请稍后重试')
    }
  }
}

// 提交新增/编辑
const handleSubmit = async () => {
  if (submitting.value) return
  try {
    await formRef.value.validate()
  } catch {
    return
  }
  submitting.value = true
  try {
    const payload = {
      userCode: form.userCode.trim(),
      name: form.name.trim(),
      phone: (form.phone || '').trim(),
      personnelType: form.personnelType,
      serviceGroup: form.personnelType === 5 ? form.serviceGroup : 0,
      batch: form.personnelType === 2 ? form.batch : 0,
      sortOrder: Number(form.sortOrder),
      groupSortOrder: hasTypeGroup.value ? Number(form.groupSortOrder) || 0 : 0,
      remark: (form.remark || '').trim(),
      // 新增默认停用（不参与值班），需在弹窗中手动选择启用；编辑时保留原状态
      status: dialogMode.value === 'edit' ? editingStatus.value : form.status,
      operator: currentOperator(),
    }
    const res = dialogMode.value === 'edit'
      ? await updateDutyPersonnel({ id: form.id, ...payload })
      : await addDutyPersonnel(payload)
    if (res?.code === 200) {
      ElMessage.success(res.message || (dialogMode.value === 'edit' ? '人员修改成功' : '人员新增成功'))
      dialogVisible.value = false
      await loadList()
    } else {
      ElMessage.error(res?.message || '保存失败')
    }
  } catch (e) {
    ElMessage.error(e.message || '保存失败')
  } finally {
    submitting.value = false
  }
}

// ============ 启用 / 停用 ============
const togglingId = ref(null)

const handleToggleStatus = async (row) => {
  // 请求处理中忽略重复点击（不使用 loading 图标）
  if (togglingId.value === row.id) return
  const nextStatus = row.status === 1 ? 0 : 1
  const actionText = nextStatus === 1 ? '启用' : '停用'
  try {
    await ElMessageBox.confirm(
      nextStatus === 1
        ? `确认启用人员「${row.name}（${row.userCode}）」吗？启用后将参与值班排班。`
        : `确认停用人员「${row.name}（${row.userCode}）」吗？停用后不再参与自动排班与周报人员候选，历史排班记录不受影响。`,
      `${actionText}确认`,
      {
        confirmButtonText: `确认${actionText}`,
        cancelButtonText: '取消',
        type: 'warning',
      }
    )
  } catch {
    return
  }
  togglingId.value = row.id
  try {
    const res = await toggleDutyPersonnelStatus({
      id: row.id,
      status: nextStatus,
      operator: currentOperator(),
    })
    if (res?.code === 200) {
      ElMessage.success(res.message || `人员已${actionText}`)
      await loadList()
    } else {
      ElMessage.error(res?.message || `${actionText}失败`)
    }
  } catch (e) {
    ElMessage.error(e.message || `${actionText}失败`)
  } finally {
    togglingId.value = null
  }
}

// 是否存在任意行操作权限（无权限时操作列显示占位符）
const hasAnyActionPermission = computed(() =>
  ['duty:personnelEdit', 'duty:personnelToggle'].some((code) =>
    permissionStore.hasPermission(code)
  )
)

onMounted(async () => {
  await nextTick()
  if (tableWrapperRef.value) {
    updateTableHeight()
    tableResizeObserver = new ResizeObserver(updateTableHeight)
    tableResizeObserver.observe(tableWrapperRef.value)
  }
  await loadList()
})

onBeforeUnmount(() => {
  if (tableResizeObserver) {
    tableResizeObserver.disconnect()
    tableResizeObserver = null
  }
})
</script>

<template>
  <div class="personnel-page" @copy.prevent @cut.prevent>
    <!-- 页面工具栏 -->
    <div class="page-toolbar">
      <div class="title-area">
        <h2 class="page-title">值班人员管理</h2>
        <span class="title-sub">维护值班人员基础信息，停用后不再参与自动排班与周报人员候选</span>
      </div>
      <div class="toolbar-actions">
        <el-button
          v-if="permissionStore.hasPermission('duty:personnelAdd')"
          type="primary"
          class="btn-primary-custom"
          @click="openAddDialog"
        >
          <el-icon><Plus /></el-icon>
          &nbsp;新增人员
        </el-button>
      </div>
    </div>

    <!-- 筛选栏 -->
    <div class="filter-bar">
      <el-input
        v-model="filters.keyword"
        class="filter-input"
        placeholder="姓名 / 域账号 / 手机号"
        clearable
        :prefix-icon="Search"
        @keyup.enter="handleSearch"
        @clear="handleSearch"
      />
      <el-select
        v-model="filters.personnelType"
        class="filter-select"
        placeholder="人员类型"
        clearable
        @change="handleSearch"
      >
        <el-option
          v-for="opt in PERSONNEL_TYPE_OPTIONS"
          :key="opt.value"
          :label="opt.label"
          :value="opt.value"
        />
      </el-select>
      <el-select
        v-model="filters.status"
        class="filter-select filter-select-sm"
        placeholder="状态"
        clearable
        @change="handleSearch"
      >
        <el-option label="启用" :value="1" />
        <el-option label="停用" :value="0" />
      </el-select>
      <el-select
        v-model="filters.sortBy"
        class="filter-select filter-select-sort"
        placeholder="排序方式"
        @change="handleSearch"
      >
        <el-option label="类型 + 类型内排序" value="typeSort" />
        <el-option label="类型 + 组名 + 组内排序" value="groupSort" />
      </el-select>
      <el-button type="primary" class="query-btn" @click="handleSearch">查询</el-button>
      <el-button class="btn-outline" @click="handleReset">重置</el-button>
      <span class="total-hint">共 {{ total }} 人</span>
    </div>

    <!-- 值班人员列表 -->
    <div class="card">
      <div class="card-header">
        <div class="card-title">
          <el-icon><User /></el-icon>
          值班人员列表
        </div>
        <span class="help-btn" @click="helpVisible = true">
          <el-icon><QuestionFilled /></el-icon>
          字段说明
        </span>
      </div>
      <div ref="tableWrapperRef" class="table-wrapper">
        <el-table
          :data="tableData"
          v-loading="loading"
          :max-height="tableMaxHeight || undefined"
          class="personnel-table"
          row-key="id"
          border
        >
          <el-table-column label="序号" min-width="60" align="center">
            <template #default="{ $index }">{{ (page - 1) * pageSize + $index + 1 }}</template>
          </el-table-column>
          <el-table-column label="姓名" min-width="90" align="center">
            <template #default="{ row }">
              <span class="name-text">{{ row.name }}</span>
            </template>
          </el-table-column>
          <el-table-column label="域账号" min-width="110" align="center">
            <template #default="{ row }">
              <span class="code-text">{{ row.userCode }}</span>
            </template>
          </el-table-column>
          <el-table-column label="人员类型" align="center">
            <el-table-column label="类型" min-width="100" align="center">
              <template #default="{ row }">
                <el-tag size="small" effect="plain" :type="getTypeMeta(row.personnelType).tagType">
                  {{ getTypeMeta(row.personnelType).label }}
                </el-tag>
              </template>
            </el-table-column>
            <el-table-column label="类型内排序" min-width="90" align="center">
              <template #default="{ row }">{{ row.sortOrder ?? 0 }}</template>
            </el-table-column>
          </el-table-column>
          <el-table-column label="类型内分组" align="center">
            <el-table-column label="组名" min-width="110" align="center">
              <template #default="{ row }">
                <el-tag
                  v-if="row.personnelType === 5"
                  size="small"
                  :type="getServiceGroupTagType(row.serviceGroup)"
                  effect="light"
                >
                  {{ getServiceGroupLabel(row.serviceGroup) }}
                </el-tag>
                <el-tag
                  v-else-if="row.personnelType === 2 && row.batch === 1"
                  size="small"
                  type="success"
                  effect="light"
                >
                  跑批人员
                </el-tag>
                <span v-else class="empty-text">—</span>
              </template>
            </el-table-column>
            <el-table-column label="组内排序" min-width="80" align="center">
              <template #default="{ row }">{{ row.groupSortOrder || '-' }}</template>
            </el-table-column>
          </el-table-column>
          <el-table-column label="手机号" min-width="115" align="center">
            <template #default="{ row }">{{ row.phone || '—' }}</template>
          </el-table-column>
          <el-table-column label="状态" min-width="80" align="center">
            <template #default="{ row }">
              <el-tag :type="row.status === 1 ? 'success' : 'info'" size="small" effect="light">
                {{ row.status === 1 ? '启用' : '停用' }}
              </el-tag>
            </template>
          </el-table-column>
          <el-table-column label="操作" min-width="120" align="center" fixed="right">
            <template #default="{ row }">
              <div v-if="hasAnyActionPermission" class="row-actions">
                <el-button
                  v-if="permissionStore.hasPermission('duty:personnelEdit')"
                  link
                  type="primary"
                  size="small"
                  @click="openEditDialog(row)"
                >
                  编辑
                </el-button>
                <el-button
                  v-if="permissionStore.hasPermission('duty:personnelToggle')"
                  link
                  class="toggle-btn"
                  :type="row.status === 1 ? 'warning' : 'success'"
                  size="small"
                  @click="handleToggleStatus(row)"
                >
                  {{ row.status === 1 ? '停用' : '启用' }}
                </el-button>
              </div>
              <span v-else class="empty-text">—</span>
            </template>
          </el-table-column>
        </el-table>
      </div>
      <div class="pagination-bar">
        <el-pagination
          :current-page="page"
          :page-size="pageSize"
          :total="total"
          :page-sizes="PAGE_SIZES"
          layout="total, sizes, prev, pager, next, jumper"
          background
          @current-change="handlePageChange"
          @size-change="handlePageSizeChange"
        />
      </div>
    </div>

    <!-- 新增 / 编辑弹窗 -->
    <el-dialog
      v-model="dialogVisible"
      :title="dialogMode === 'edit' ? '编辑值班人员' : '新增值班人员'"
      width="640px"
      :close-on-click-modal="false"
      class="personnel-dialog"
    >
      <el-form
        ref="formRef"
        :model="form"
        :rules="formRules"
        label-width="92px"
        class="personnel-form"
      >
        <el-row :gutter="16">
          <el-col :span="12">
            <el-form-item label="类型" prop="personnelType">
              <el-select
                v-model="form.personnelType"
                placeholder="请选择类型"
                style="width: 100%"
                @change="handleTypeChange"
              >
                <el-option
                  v-for="opt in PERSONNEL_TYPE_OPTIONS"
                  :key="opt.value"
                  :label="opt.label"
                  :value="opt.value"
                />
              </el-select>
            </el-form-item>
          </el-col>
          <el-col v-if="dialogMode === 'add'" :span="12">
            <el-form-item label="状态">
              <el-select v-model="form.status" style="width: 100%">
                <el-option label="停用（不参与值班）" :value="0" />
                <el-option label="启用（参与值班）" :value="1" />
              </el-select>
            </el-form-item>
          </el-col>
          <el-col :span="12">
            <el-form-item label="域账号" prop="userCode">
              <el-input
                v-model="form.userCode"
                :disabled="dialogMode === 'edit'"
                placeholder="如：zhangsan"
              />
            </el-form-item>
          </el-col>
          <el-col :span="12">
            <el-form-item label="姓名" prop="name">
              <el-input v-model="form.name" placeholder="请输入中文姓名" />
            </el-form-item>
          </el-col>
          <el-col :span="12">
            <el-form-item label="手机号" prop="phone">
              <el-input v-model="form.phone" placeholder="请输入手机号" />
            </el-form-item>
          </el-col>
          <el-col v-if="form.personnelType === 5" :span="12">
            <el-form-item label="服务台分组" prop="serviceGroup">
              <el-select
                v-model="form.serviceGroup"
                placeholder="请选择服务台分组"
                style="width: 100%"
                @change="handleServiceGroupChange"
              >
                <el-option
                  v-for="opt in SERVICE_GROUP_OPTIONS"
                  :key="opt.value"
                  :label="opt.label"
                  :value="opt.value"
                />
              </el-select>
            </el-form-item>
          </el-col>
          <el-col v-if="form.personnelType === 2" :span="12">
            <el-form-item label="跑批人员">
              <el-switch
                v-model="form.batch"
                :active-value="1"
                :inactive-value="0"
                @change="handleBatchChange"
              />
              <span class="switch-hint">开启后参与跑批轮班</span>
            </el-form-item>
          </el-col>
          <el-col :span="12">
            <el-form-item label="类型内排序" prop="sortOrder">
              <el-input-number
                v-model="form.sortOrder"
                :min="1"
                :max="9999"
                disabled
                :controls="false"
                placeholder="选择类型后自动生成"
                style="width: 100%"
              />
            </el-form-item>
          </el-col>
          <el-col v-if="hasTypeGroup" :span="12">
            <el-form-item label="组内排序" prop="groupSortOrder">
              <el-input-number
                v-model="form.groupSortOrder"
                :min="0"
                :max="9999"
                disabled
                :controls="false"
                placeholder="选择分组后自动生成"
                style="width: 100%"
              />
            </el-form-item>
          </el-col>
          <el-col :span="24">
            <el-form-item label="备注" prop="remark">
              <el-input
                v-model="form.remark"
                type="textarea"
                class="remark-input"
                :rows="2"
                resize="none"
                placeholder="选填"
              />
            </el-form-item>
          </el-col>
        </el-row>
      </el-form>
      <template #footer>
        <el-button @click="dialogVisible = false">取消</el-button>
        <el-button type="primary" :loading="submitting" @click="handleSubmit">保存</el-button>
      </template>
    </el-dialog>

    <!-- 字段逻辑说明弹窗 -->
    <el-dialog v-model="helpVisible" width="680px" class="personnel-help-dialog">
      <template #header>
        <div class="help-header">
          <span class="help-header-icon">
            <el-icon><QuestionFilled /></el-icon>
          </span>
          <div class="help-header-text">
            <div class="help-header-title">字段逻辑说明</div>
            <div class="help-header-sub">值班人员各字段取值与业务规则</div>
          </div>
        </div>
      </template>
      <div class="help-sections">
        <div class="help-section">
          <div class="help-section-title">基础信息</div>
          <div class="help-card">
            <div class="help-row">
              <span class="help-tag">类型</span>
              <span class="help-desc">人员所属值班类型：1-ECC、2-系统运维、3-网络运维、4-甲方PM、5-运维服务台、6-其他人员，各类型分别参与对应的值班排班。</span>
            </div>
            <div class="help-row">
              <span class="help-tag">域账号</span>
              <span class="help-desc">人员域账号，全局唯一；新增后不可修改（排班表、交接班表通过域账号关联人员）。</span>
            </div>
            <div class="help-row">
              <span class="help-tag">姓名</span>
              <span class="help-desc">人员中文姓名，必填。</span>
            </div>
            <div class="help-row">
              <span class="help-tag">手机号</span>
              <span class="help-desc">人员手机号，必填，最长 20 个字符。</span>
            </div>
            <div class="help-row">
              <span class="help-tag">备注</span>
              <span class="help-desc">选填，最多 500 个字符。</span>
            </div>
          </div>
        </div>
        <div class="help-section">
          <div class="help-section-title">状态与分组</div>
          <div class="help-card">
            <div class="help-row">
              <span class="help-tag">状态</span>
              <span class="help-desc">0-停用、1-启用。新增人员默认停用（不参与值班），需手动启用后才参与自动排班与周报人员候选；停用后不再参与排班，历史排班记录不受影响。</span>
            </div>
            <div class="help-row">
              <span class="help-tag">服务台分组</span>
              <span class="help-desc">仅运维服务台必填，取值 1-业务组、2-财务组、3-办公组；服务台排班按分组每天各出一人。</span>
            </div>
            <div class="help-row">
              <span class="help-tag">跑批人员</span>
              <span class="help-desc">仅系统运维可选，开启后参与跑批轮班（A 角、B 角每天按组内排序轮换）。</span>
            </div>
          </div>
        </div>
        <div class="help-section">
          <div class="help-section-title">排序规则</div>
          <div class="help-card">
            <div class="help-row">
              <span class="help-tag">类型内排序</span>
              <span class="help-desc">必填，系统自动按“同类型所有人员（含停用人员）最大排序号 + 1”填入，不可手动输入；同类型内不允许重复，停用人员占用的号不可复用；ECC、网络运维、甲方PM 等类型按该排序轮换值班。</span>
            </div>
            <div class="help-row">
              <span class="help-tag">组内排序</span>
              <span class="help-desc">仅运维服务台、系统运维-跑批人员维护；服务台按各服务台分组分别排序，跑批人员整体为一组；系统自动按“同分组最大组内排序 + 1”填入，不可手动输入；同分组内不允许重复，停用人员占用值不可复用；其余类型固定为 0（列表显示 -）。</span>
            </div>
          </div>
        </div>
        <div class="help-section">
          <div class="help-section-title">保留规则</div>
          <div class="help-card">
            <div class="help-row">
              <span class="help-tag help-tag-warn">人员删除</span>
              <span class="help-desc">人员不允许删除，离岗请停用。</span>
            </div>
          </div>
        </div>
      </div>
      <template #footer>
        <el-button type="primary" class="btn-primary-custom" @click="helpVisible = false">知道了</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.personnel-page {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 16px 24px;
  height: 100%;
  box-sizing: border-box;
  overflow: hidden;
  /* 页面禁止选中复制 */
  user-select: none;
  -webkit-user-select: none;
  --primary: #2563eb;
  --primary-light: #3b82f6;
  --primary-bg: #eff6ff;
  --primary-border: #bfdbfe;
  --warning: #f59e0b;
  --danger: #dc2626;
  --success: #16a34a;
  --text-1: #0f172a;
  --text-2: #334155;
  --text-3: #64748b;
  --text-4: #94a3b8;
  --bg-page: #f1f5f9;
  --bg-card: #ffffff;
  --border: #e2e8f0;
  --border-light: #f1f5f9;
  --shadow-sm: 0 1px 2px rgba(0, 0, 0, 0.04);
  --radius: 10px;
}

/* 工具栏 */
.page-toolbar {
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-shrink: 0;
}
.title-area {
  display: flex;
  align-items: baseline;
  gap: 12px;
}
.page-title {
  font-size: 20px;
  font-weight: 700;
  color: var(--text-1);
  margin: 0;
}
.title-sub {
  font-size: 12px;
  color: var(--text-4);
}
.help-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 4px 10px;
  font-size: 12px;
  font-weight: 500;
  line-height: 1.4;
  color: var(--primary);
  background: var(--primary-bg);
  border: 1px solid var(--primary-border);
  border-radius: 999px;
  cursor: pointer;
  transition: all 0.2s;
}
.help-btn .el-icon {
  font-size: 14px;
}
.help-btn:hover {
  color: #fff;
  background: var(--primary);
  border-color: var(--primary);
}
/* 字段逻辑说明弹窗 */
.help-header {
  display: flex;
  align-items: center;
  gap: 12px;
}
.help-header-icon {
  width: 38px;
  height: 38px;
  border-radius: 10px;
  background: var(--primary-bg);
  color: var(--primary);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 20px;
  flex-shrink: 0;
}
.help-header-title {
  font-size: 16px;
  font-weight: 700;
  color: var(--text-1);
  line-height: 1.3;
}
.help-header-sub {
  margin-top: 2px;
  font-size: 12px;
  color: var(--text-4);
}
.help-sections {
  display: flex;
  flex-direction: column;
  gap: 14px;
  max-height: 60vh;
  overflow-y: auto;
  padding-right: 4px;
}
.help-sections::-webkit-scrollbar {
  width: 6px;
}
.help-sections::-webkit-scrollbar-thumb {
  background: #cbd5e1;
  border-radius: 3px;
}
.help-sections::-webkit-scrollbar-track {
  background: transparent;
}
.help-section-title {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 8px;
  font-size: 12px;
  font-weight: 600;
  color: var(--text-3);
  letter-spacing: 0.3px;
}
.help-section-title::before {
  content: '';
  width: 3px;
  height: 12px;
  border-radius: 2px;
  background: var(--primary);
}
.help-card {
  background: #f8fafc;
  border: 1px solid var(--border);
  border-radius: 10px;
  overflow: hidden;
}
.help-row {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  padding: 9px 14px;
}
.help-row + .help-row {
  border-top: 1px dashed var(--border);
}
.help-tag {
  flex-shrink: 0;
  width: 84px;
  box-sizing: border-box;
  text-align: center;
  font-size: 12px;
  font-weight: 600;
  line-height: 1.5;
  padding: 2px 6px;
  color: var(--primary);
  background: var(--primary-bg);
  border: 1px solid var(--primary-border);
  border-radius: 6px;
}
.help-tag-warn {
  color: var(--warning);
  background: #fffbeb;
  border-color: #fde68a;
}
.help-desc {
  flex: 1;
  font-size: 13px;
  line-height: 1.65;
  color: var(--text-2);
}
.toolbar-actions {
  display: flex;
  gap: 10px;
}

/* 按钮 */
.btn-outline {
  border: 1px solid var(--border) !important;
  color: var(--text-2) !important;
  background: var(--bg-card) !important;
}
.btn-outline:hover {
  border-color: var(--primary) !important;
  color: var(--primary) !important;
}
.btn-primary-custom {
  background: var(--primary) !important;
  border-color: var(--primary) !important;
}
.btn-primary-custom:hover {
  background: var(--primary-light) !important;
}
/* 查询按钮固定宽度，避免点击后布局跳动 */
.query-btn {
  width: 64px;
}

/* 筛选栏 */
.filter-bar {
  background: var(--bg-card);
  padding: 10px 16px;
  border-radius: var(--radius);
  border: 1px solid var(--border);
  display: flex;
  gap: 12px;
  align-items: center;
  flex-shrink: 0;
}
.filter-input {
  width: 240px;
}
.filter-select {
  width: 140px;
}
.filter-select-sm {
  width: 110px;
}
.filter-select-sort {
  width: 200px;
}
.total-hint {
  margin-left: auto;
  font-size: 12px;
  color: var(--text-4);
  white-space: nowrap;
}

/* 卡片 */
.card {
  flex: 1;
  min-height: 0;
  background: var(--bg-card);
  border-radius: var(--radius);
  border: 1px solid var(--border);
  display: flex;
  flex-direction: column;
  overflow: hidden;
}
.card-header {
  padding: 10px 16px;
  border-bottom: 1px solid var(--border-light);
  display: flex;
  justify-content: space-between;
  align-items: center;
  background: #fafafa;
  flex-shrink: 0;
}
.card-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-1);
  display: flex;
  align-items: center;
  gap: 8px;
}
.table-wrapper {
  flex: 1;
  min-height: 0;
  overflow: hidden;
}
.personnel-table :deep(.el-table__header th) {
  font-size: 12px;
  font-weight: 600;
  color: var(--text-3);
  background: #fafafa;
  white-space: nowrap;
  padding: 10px 0;
}
/* 表头文字不换行（含嵌套父/子表头） */
.personnel-table :deep(.el-table__header th .cell) {
  white-space: nowrap;
}
/* 表头单元格分割线加粗 */
.personnel-table :deep(.el-table__header .el-table__cell) {
  border-right: 2px solid var(--el-table-border-color, #e2e8f0) !important;
  border-bottom: 2px solid var(--el-table-border-color, #e2e8f0) !important;
}
.personnel-table :deep(.el-table__body td) {
  font-size: 13px;
  padding: 10px 0;
}
.name-text {
  font-weight: 600;
  color: var(--text-1);
}
.code-text {
  font-family: 'Consolas', 'Monaco', monospace;
  font-size: 12px;
  color: var(--text-2);
}
.empty-text {
  color: var(--text-4);
}
.row-actions {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}
.row-actions :deep(.el-button + .el-button) {
  margin-left: 0;
}
/* 启用/停用按钮固定宽度：文字/布局变化时不改变按钮宽度，避免按钮组左右跳动 */
.row-actions :deep(.toggle-btn) {
  width: 52px;
  justify-content: center;
}
.pagination-bar {
  padding: 10px 16px;
  border-top: 1px solid var(--border-light);
  display: flex;
  justify-content: flex-end;
  flex-shrink: 0;
}

/* 弹窗表单 */
.personnel-form {
  padding: 4px 8px 0;
}
/* 备注输入框固定两行高度，内容溢出也不显示滚动条 */
.personnel-form :deep(.remark-input .el-textarea__inner) {
  overflow: hidden;
}
.switch-hint {
  margin-left: 10px;
  font-size: 12px;
  color: var(--text-4);
}
</style>
