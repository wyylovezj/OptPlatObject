/**
 * @author： 魏阳阳
 * @desc：ITSM 网络访问关系拓扑 - 前端固定字典
 * @date： 2026-11-23
 *
 * 环境编码与接口字段保持一致：prod / prerelease / zb / sit / dev / uat / other，all 表示全部环境。
 * 环境页签、访问用途 Tab 均为前端固定配置，不再由接口下发。
 */

// 环境页签：全部置首，其后为生产/预发/灾备/集成测试(SIT)/开发测试/用户测试(UAT)（默认选中 all）
export const ENV_OPTIONS = [
  { value: 'all', label: '全部' },
  { value: 'prod', label: '生产' },
  { value: 'prerelease', label: '预发' },
  { value: 'zb', label: '灾备' },
  { value: 'sit', label: '集成测试' },
  { value: 'dev', label: '开发测试' },
  { value: 'uat', label: '用户测试' },
  { value: 'other', label: '其他' },
]

// 访问用途分类（明细表 Tab，与接口 accessType 字段值一致）
export const ACCESS_TYPES = ['应用系统间访问', '固定终端访问', '自定义终端访问']

// 首次进入页面的默认筛选：全部环境、全部访问方向、应用系统间访问
export const DEFAULT_ENV = 'all'
export const DEFAULT_DIRECTION = 'all'

// 环境编码 → 中文标签（用于中心节点角标、导出文件名等；未知编码原样返回）
const ENV_LABELS = {
  prod: '生产',
  prerelease: '预发',
  zb: '灾备',
  sit: '集成测试',
  dev: '开发测试',
  uat: '用户测试',
  other: '其他',
  // 历史编码兼容：旧数据/旧接口若仍返回 test，按集成测试展示，避免表格出现英文编码
  test: '集成测试',
  all: '全部环境',
}

export function envLabel(code) {
  if (!code) return ''
  return ENV_LABELS[code] || code
}
