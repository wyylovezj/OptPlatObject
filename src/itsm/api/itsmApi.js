/**
 * @author： 魏阳阳
 * @desc：应用系统网络访问关系拓扑接口（访问 RBAC 后端 /itsm 模块）
 * @date： 2026-11-23
 */
import axios from 'axios'

// ITSM 拓扑服务地址：RBAC 后端（Flask，默认 5000 端口）
const itsmIp = window.APP_CONFIG?.RBAC_IP || 'http://127.0.0.1:5000'

// 全局筛选条件 → 后端查询参数（保持与接口字段一致，空值不下发）
function buildParams(filters = {}) {
  const params = {}
  if (filters.system) params.system = filters.system
  if (filters.env) params.env = filters.env
  if (filters.direction) params.direction = filters.direction
  if (filters.hideCommon) params.hideCommon = 1
  if (filters.keyword) params.keyword = filters.keyword
  return params
}

// 页面初始化数据：业务系统清单、默认中心系统，以及默认系统在全部环境/方向/用途下的拓扑与明细
// （首屏拿到即渲染，无需再发第二次请求）
export const getItsmBootstrap = async () => {
  const response = await axios.get(`${itsmIp}/itsm/systems`)
  return response.data
}

// 业务系统清单刷新：下拉框展开时调用，只取清单（listOnly=1），不携带拓扑数据
export const getItsmSystemsList = async () => {
  const response = await axios.get(`${itsmIp}/itsm/systems`, { params: { listOnly: 1 } })
  return response.data
}

// 拓扑查询：返回当前筛选下的全部明细策略
// 环境参数取值为 prod / prerelease / test / dev，all 或不传表示全部环境
// onDownloadProgress：axios 原生下载进度回调（浏览器 XHR 下可按字节计算真实进度）
export const getItsmTopology = async (filters, onDownloadProgress) => {
  const response = await axios.get(`${itsmIp}/itsm/topology`, {
    params: buildParams(filters),
    onDownloadProgress,
  })
  return response.data
}
