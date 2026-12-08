import { App, Button, Space, Table } from 'antd';
import { useNavigate } from 'react-router-dom';
import { get, post } from '../api';
import PageHeader from '../components/PageHeader';
import StatusTag from '../components/StatusTag';
import { WAIT_STATUS } from '../constants';
import { useAction, useAsync } from '../hooks';
import { fmtDateTime, fmtRange, fromNow } from '../time';

export default function MyWaitlist() {
  const nav = useNavigate();
  const { modal } = App.useApp();
  const act = useAction();
  const { data, loading, reload } = useAsync(() => get<any[]>('/api/waitlist/mine'), []);

  const cancel = (w: any) =>
    modal.confirm({
      title: '退出候补？',
      content: `${w.device_name} ${fmtRange(w.start_at, w.end_at)}`,
      okText: '退出候补',
      okButtonProps: { danger: true },
      onOk: async () => {
        if (await act(post(`/api/waitlist/${w.wait_id}/cancel`), '已退出候补')) void reload();
      },
    });
  const accept = async (w: any) => {
    if (await act(post(`/api/reservations/${w.offered_res_id}/accept-offer`), '已确认名额')) void reload();
  };

  return (
    <>
      <PageHeader title="我的候补" desc="时段被释放后按排队先后顺延；拿到名额后需在限定时间内确认，逾期名额会顺延给下一位。" />
      <div className="table-card">
        <Table
          scroll={{ x: 'max-content' }}
          rowKey="wait_id"
          loading={loading}
          dataSource={data}
          pagination={{ pageSize: 10 }}
          columns={[
            { title: '设备', render: (_, w: any) => <a onClick={() => nav(`/devices/${w.device_id}`)}>{w.device_name}</a> },
            { title: '候补时段', render: (_, w: any) => fmtRange(w.start_at, w.end_at) },
            {
              title: '状态',
              render: (_, w: any) => (
                <Space>
                  <StatusTag map={WAIT_STATUS} value={w.status} />
                  {w.status === 'waiting' && <span className="muted">排第 {w.position} 位</span>}
                  {w.status === 'offered' && w.res_status === 'offered' && <span style={{ color: '#8a713e' }}>{fromNow(w.offer_expires_at)}截止</span>}
                </Space>
              ),
            },
            { title: '加入时间', dataIndex: 'created_at', render: fmtDateTime },
            {
              title: '操作',
              render: (_, w: any) => (
                <Space>
                  {w.status === 'waiting' && <Button size="small" danger type="text" onClick={() => cancel(w)}>退出候补</Button>}
                  {w.status === 'offered' && w.res_status === 'offered' && <Button size="small" type="primary" onClick={() => accept(w)}>确认名额</Button>}
                </Space>
              ),
            },
          ]}
        />
      </div>
    </>
  );
}
