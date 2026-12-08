import { App, Input } from 'antd';
import { useCallback } from 'react';
import { post } from '../api';
import { useAuth } from '../auth';
import { now, tz } from '../time';

export interface ResLike {
  res_id: number;
  status: string;
  start_at: string;
  end_at: string;
  device_name: string;
  offer_expires_at?: string | null;
}

/** 预约的可用操作与执行逻辑（工作台、我的预约共用） */
export function useResActions(after: () => void) {
  const { modal, message } = App.useApp();
  const { meta, refresh } = useAuth();
  const early = meta?.params.checkin_early_min ?? 15;
  const grace = meta?.params.noshow_grace_min ?? 15;
  const freeHours = meta?.params.cancel_free_hours ?? 2;

  const run = useCallback(
    async (p: Promise<unknown>, ok: string) => {
      try {
        const r = (await p) as { violations?: { name: string; points: number }[] };
        if (r?.violations?.length) message.warning(`${ok}，但超时使用，记 ${r.violations[0].points} 分`);
        else message.success(ok);
        after();
        void refresh();
      } catch (e) {
        message.error((e as Error).message);
      }
    },
    [after, message, refresh],
  );

  const can = (r: ResLike) => {
    const t = now();
    const s = tz(r.start_at);
    return {
      checkIn: r.status === 'approved' && !t.isBefore(s.subtract(early, 'minute')) && !t.isAfter(s.add(grace, 'minute')),
      checkInSoon: r.status === 'approved' && t.isBefore(s.subtract(early, 'minute')),
      checkOut: r.status === 'in_use',
      cancel: ['pending', 'approved'].includes(r.status) && s.isAfter(t),
      accept: r.status === 'offered',
    };
  };

  const checkIn = (r: ResLike) => run(post(`/api/reservations/${r.res_id}/check-in`), '签到成功，开始使用');
  const checkOut = (r: ResLike) =>
    modal.confirm({
      title: '确认签退？',
      content: tz(r.end_at).isAfter(now()) ? '提前签退后，剩余时段会释放给候补队列中的同学。' : '签退后本次使用结束。',
      okText: '签退',
      onOk: () => run(post(`/api/reservations/${r.res_id}/check-out`), '已签退'),
    });
  const accept = (r: ResLike) => run(post(`/api/reservations/${r.res_id}/accept-offer`), '已确认候补名额');
  const decline = (r: ResLike) =>
    modal.confirm({
      title: '放弃这个候补名额？',
      content: '放弃后名额会顺延给下一位候补者，不计违规。',
      okText: '放弃',
      okButtonProps: { danger: true },
      onOk: () => run(post(`/api/reservations/${r.res_id}/cancel`, { reason: '放弃候补名额' }), '已放弃'),
    });
  const cancel = (r: ResLike) => {
    const late = r.status === 'approved' && tz(r.start_at).diff(now(), 'minute') < freeHours * 60;
    let reason = '';
    modal.confirm({
      title: '取消这次预约？',
      content: (
        <div>
          <div style={{ marginBottom: 8 }}>{r.device_name}</div>
          {late && <div style={{ color: '#ba4842', marginBottom: 8 }}>距开始已不足 {freeHours} 小时，取消将记一次“临近取消”违规。</div>}
          <Input.TextArea rows={2} placeholder="取消原因（选填）" maxLength={200} onChange={(e) => (reason = e.target.value)} />
        </div>
      ),
      okText: '取消预约',
      cancelText: '再想想',
      okButtonProps: { danger: true },
      onOk: () => run(post(`/api/reservations/${r.res_id}/cancel`, { reason: reason || undefined }), '预约已取消'),
    });
  };

  return { can, checkIn, checkOut, accept, decline, cancel };
}
