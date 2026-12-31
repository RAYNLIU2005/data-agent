import { queryAuthorizationMinutes } from './turn-grants.js';
export const expiryNotice = '本轮查询已达到 ' + queryAuthorizationMinutes + ' 分钟授权时限，已停止。当前结果不完整，不能作为全期合计。如需继续，请在原会话重新发送问题和统计范围。';
