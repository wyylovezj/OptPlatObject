/**
 * @author： 魏阳阳
 * @email： weiyangyang@cinda.com.cn
 * @desc： 值班人员管理接口（duty_personnel 表，访问 RBAC 后端服务）
 * @date： 2026-12-17
 * @lastModifiedBy： 魏阳阳
 * @lastModifiedTime： 2026-12-17
 */
import axios from 'axios'
import { RBAC_IP } from '@/utils/dutyPageData.js'

// 值班人员列表接口：按关键字/人员类型/状态筛选并分页返回 duty_personnel 表数据
// 请求参数：{ keyword, personnelType, status, sortBy, page, pageSize }
// sortBy：typeSort-类型+类型内排序（默认）；groupSort-类型+组名+组内排序
export const getDutyPersonnelList = async (params = {}) => {
  try {
    const response = await axios.post(`${RBAC_IP.value}/duty_personnel_list`, params)
    return response.data
  } catch (error) {
    throw new Error(error.response?.data?.message || '获取值班人员列表失败')
  }
}

// 获取指定人员类型的可选类型内排序接口：排除同类型所有人员（含停用）已占用的排序号
// 请求参数：{ personnelType, excludeId? }，响应 data.nextSortOrder（自增默认值）与 data.availableSortOrders
export const getDutyPersonnelNextSort = async (data) => {
  try {
    const response = await axios.post(`${RBAC_IP.value}/duty_personnel_next_sort`, data)
    return response.data
  } catch (error) {
    throw new Error(error.response?.data?.message || '获取可选排序号失败')
  }
}

// 获取指定分组的可选组内排序接口：排除同分组所有人员（含停用）已占用的组内排序
// 请求参数：{ personnelType, serviceGroup?, excludeId? }，响应 data.nextGroupSortOrder（自增默认值）与 data.availableGroupSortOrders
export const getDutyPersonnelGroupSortOptions = async (data) => {
  try {
    const response = await axios.post(`${RBAC_IP.value}/duty_personnel_group_sort_options`, data)
    return response.data
  } catch (error) {
    throw new Error(error.response?.data?.message || '获取可选组内排序失败')
  }
}

// 新增值班人员接口
export const addDutyPersonnel = async (data) => {
  try {
    const response = await axios.post(`${RBAC_IP.value}/duty_personnel_add`, data)
    return response.data
  } catch (error) {
    throw new Error(error.response?.data?.message || '新增值班人员失败')
  }
}

// 修改值班人员接口（域账号不允许修改）
export const updateDutyPersonnel = async (data) => {
  try {
    const response = await axios.post(`${RBAC_IP.value}/duty_personnel_update`, data)
    return response.data
  } catch (error) {
    throw new Error(error.response?.data?.message || '修改值班人员失败')
  }
}

// 启用/停用值班人员接口：status 0-停用 / 1-启用
export const toggleDutyPersonnelStatus = async (data) => {
  try {
    const response = await axios.post(`${RBAC_IP.value}/duty_personnel_status`, data)
    return response.data
  } catch (error) {
    throw new Error(error.response?.data?.message || '更新人员状态失败')
  }
}
