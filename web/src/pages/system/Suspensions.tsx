import { App, Button, Table, Tag } from 'antd';
import { get, post } from '../../api';
import PageHeader from '../../components/PageHeader';
import { useAsync } from '../../hooks';
import { fmtDateTime } from '../../time';

export default function Suspensions() {
  const { modal, message } = App.useApp();
  const list = useAsync(() => get<any[]>('/api/admin/suspensions'), []);
  const lift = (s: any) =>
    modal.confirm({
      title: `解除 ${s.user_name} 的预约暂停？`,
      content: '解除后该用户可以立即预约。违规记录本身不会撤销。',
      okText: '解除',
      onOk: async () => {
        try {
          await post(`/api/admin/suspensions/${s.susp_id}/lift`);
          message.success('已解除');
          void list.reload();
        } catch (e) {
          message.error((e as Error).message);
        }
      },
    });
  return (
    <>
      <PageHeader title="暂停记录" desc="违规分达到暂停线时由数据库触发器自动生成暂停记录；申诉成功使分数回落时自动解除。" />
      <div className="table-card">
        <Table
          scroll={{ x: 'max-content' }}
          rowKey="susp_id"
          loading={list.loading}
          dataSource={list.data}
          pagination={{ pageSize: 12 }}
          columns={[
            { title: '用户', render: (_, s: any) => <span><b>{s.user_name}</b> <span className="muted mono">{s.account}</span></span> },
            { title: '暂停期', render: (_, s: any) => `${fmtDateTime(s.start_at)} 至 ${fmtDateTime(s.end_at)}` },
            { title: '原因', dataIndex: 'reason' },
            {
              title: '状态',
              render: (_, s: any) => s.active ? <Tag color="red" bordered={false}>生效中</Tag>
                : s.lifted_at ? <Tag bordered={false}>已解除（{s.lifted_by_name ?? '系统'}）</Tag> : <Tag bordered={false}>已到期</Tag>,
            },
            { title: '', render: (_, s: any) => s.active && <Button size="small" onClick={() => lift(s)}>手工解除</Button> },
          ]}
        />
      </div>
    </>
  );
}
