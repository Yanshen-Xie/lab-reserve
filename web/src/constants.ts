export interface StatusInfo {
  label: string;
  color: string;
}

export const RES_STATUS: Record<string, StatusInfo> = {
  pending: { label: '待审批', color: 'orange' },
  offered: { label: '候补待确认', color: 'purple' },
  approved: { label: '已确认', color: 'green' },
  in_use: { label: '使用中', color: 'blue' },
  completed: { label: '已完成', color: 'default' },
  cancelled: { label: '已取消', color: 'default' },
  rejected: { label: '已驳回', color: 'red' },
  no_show: { label: '爽约', color: 'volcano' },
  expired: { label: '已失效', color: 'default' },
  revoked: { label: '已撤销', color: 'magenta' },
};

export const DEVICE_STATUS: Record<string, StatusInfo> = {
  available: { label: '可预约', color: 'green' },
  maintenance: { label: '维护中', color: 'gold' },
  fault: { label: '故障', color: 'red' },
  retired: { label: '已停用', color: 'default' },
};

export const WAIT_STATUS: Record<string, StatusInfo> = {
  waiting: { label: '排队中', color: 'blue' },
  offered: { label: '已到名额', color: 'purple' },
  accepted: { label: '已接受', color: 'green' },
  declined: { label: '已放弃', color: 'default' },
  expired: { label: '已失效', color: 'default' },
  cancelled: { label: '已取消', color: 'default' },
};

export const APP_STATUS: Record<string, StatusInfo> = {
  pending: { label: '待审核', color: 'orange' },
  approved: { label: '已通过', color: 'green' },
  rejected: { label: '已驳回', color: 'red' },
  withdrawn: { label: '已撤回', color: 'default' },
};

export const VIO_STATUS: Record<string, StatusInfo> = {
  valid: { label: '有效', color: 'red' },
  appealing: { label: '申诉中', color: 'orange' },
  revoked: { label: '已撤销', color: 'default' },
};

export const CREDIT_STATE: Record<string, StatusInfo> = {
  good: { label: '信用良好', color: 'green' },
  warning: { label: '信用预警', color: 'orange' },
  suspended: { label: '暂停预约', color: 'red' },
};

export const ROLE_LABEL: Record<string, string> = {
  student: '学生',
  teacher: '教师',
  lab_admin: '设备管理员',
  sys_admin: '系统管理员',
};

export const WEEKDAY = ['', '周一', '周二', '周三', '周四', '周五', '周六', '周日'];

export const LEVEL_TEXT = ['', '初级', '中级', '高级', '四级', '五级'];
