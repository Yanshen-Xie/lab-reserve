import SpectrumField from './SpectrumField';
import {
  AppstoreOutlined, AuditOutlined, DatabaseOutlined, BarChartOutlined, CalendarOutlined, ClockCircleOutlined, DashboardOutlined,
  ExperimentOutlined, KeyOutlined, LogoutOutlined, SafetyCertificateOutlined, SettingOutlined, SolutionOutlined,
  StopOutlined, TeamOutlined, ToolOutlined, WarningOutlined, MenuFoldOutlined, MenuUnfoldOutlined, DownOutlined,
} from '@ant-design/icons';
import { Avatar, Button, Drawer, Dropdown, Form, Grid, Input, Layout, Menu, Modal, Tag, type MenuProps } from 'antd';
import { useState } from 'react';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import { post } from '../api';
import { useAuth } from '../auth';
import { CREDIT_STATE, ROLE_LABEL } from '../constants';
import { useAction } from '../hooks';
import NotificationBell from './NotificationBell';

const { Sider, Header, Content } = Layout;

export default function AppLayout() {
  const { me, isAdmin, isSys, logout } = useAuth();
  const nav = useNavigate();
  const loc = useLocation();
  const act = useAction();
  const [pwdOpen, setPwdOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const screens = Grid.useBreakpoint();
  const [form] = Form.useForm();

  const items: MenuProps['items'] = [
    {
      type: 'group',
      label: '科研服务',
      children: [
        { key: '/', icon: <DashboardOutlined />, label: '工作台' },
        { key: '/devices', icon: <AppstoreOutlined />, label: '设备库' },
        { key: '/my/reservations', icon: <CalendarOutlined />, label: '我的预约' },
        { key: '/my/waitlist', icon: <ClockCircleOutlined />, label: '我的候补' },
        { key: '/my/certs', icon: <SafetyCertificateOutlined />, label: '操作资质' },
        { key: '/my/credit', icon: <WarningOutlined />, label: '信用与违规' },
      ],
    },
    ...(isAdmin
      ? [
          {
            type: 'group' as const,
            label: '实验室管理',
            children: [
              { key: '/manage/reviews', icon: <AuditOutlined />, label: '预约审批' },
              { key: '/manage/certs', icon: <SolutionOutlined />, label: '资质审核' },
              { key: '/manage/devices', icon: <ToolOutlined />, label: '设备管理' },
              { key: '/manage/violations', icon: <ExperimentOutlined />, label: '违规与申诉' },
              { key: '/manage/stats', icon: <BarChartOutlined />, label: '统计报表' },
            ],
          },
        ]
      : []),
    ...(isSys
      ? [
          {
            type: 'group' as const,
            label: '平台管理',
            children: [
              { key: '/system/users', icon: <TeamOutlined />, label: '用户管理' },
              { key: '/system/suspensions', icon: <StopOutlined />, label: '暂停记录' },
              { key: '/system/base', icon: <DatabaseOutlined />, label: '基础数据' },
              { key: '/system/params', icon: <SettingOutlined />, label: '业务参数' },
            ],
          },
        ]
      : []),
  ];

  const selected = loc.pathname.startsWith('/devices') ? '/devices' : loc.pathname;
  const credit = me ? CREDIT_STATE[me.credit?.credit_state ?? 'good'] : undefined;
  const section = selected.startsWith('/manage') ? '实验室管理' : selected.startsWith('/system') ? '平台管理' : '科研服务';
  const currentItem = items.flatMap((group) => group && 'children' in group ? group.children ?? [] : []).find((item) => item?.key === selected);
  const navigation = <>
    <button className="brand" onClick={() => { nav('/'); setMobileOpen(false); }} aria-label="精仪约首页">
      <img src="/sysu-emblem.png" alt="中山大学校徽" />
      <span className="brand-text"><span className="brand-name">精仪约</span><span className="brand-sub">高校精密仪器预约</span></span>
    </button>
    <Menu theme="dark" mode="inline" selectedKeys={[selected]} items={items} onClick={(e) => { nav(e.key); setMobileOpen(false); }} />
    <div className="sider-footer"><span className="sider-footer-mark">SYSU</span><div>中山大学<span>实验室精密设备预约系统</span></div></div>
  </>;

  const changePassword = async () => {
    const v = await form.validateFields();
    const ok = await act(post('/api/auth/password', { oldPassword: v.oldPassword, newPassword: v.newPassword }), '密码已修改');
    if (ok) {
      setPwdOpen(false);
      form.resetFields();
    }
  };

  return (
    <Layout style={{ minHeight: '100vh' }}>
      {screens.lg && <Sider width={238} collapsed={collapsed} collapsedWidth={76} className="app-sider" theme="dark">{navigation}</Sider>}
      <Drawer className="mobile-nav" placement="left" width={264} open={mobileOpen} onClose={() => setMobileOpen(false)} closable={false} styles={{ body: { padding: 0, background: '#123e32' } }}>
        {navigation}
      </Drawer>
      <Layout className="workspace" style={{ minWidth: 0 }}>
        <SpectrumField />
        <Header className="app-header">
          <div className="header-left">
            <Button type="text" className="nav-toggle" aria-label={screens.lg ? (collapsed ? '展开导航' : '收起导航') : '打开导航'} icon={collapsed || !screens.lg ? <MenuUnfoldOutlined /> : <MenuFoldOutlined />} onClick={() => screens.lg ? setCollapsed(!collapsed) : setMobileOpen(true)} />
            <div className="header-breadcrumb"><span>{section}</span><i>/</i><b>{currentItem && 'label' in currentItem ? currentItem.label : '设备详情'}</b></div>
          </div>
          <div className="header-right">
            <span className="header-hint">{me?.managedLabs?.length ? me.managedLabs.map((l) => l.name).join('、') : me?.dept_name}</span>
            {credit && me?.credit.credit_state !== 'good' && (
              <Tag color={credit.color} bordered={false} style={{ cursor: 'pointer' }} onClick={() => nav('/my/credit')}>
                {credit.label}
              </Tag>
            )}
            <NotificationBell />
            <Dropdown
              menu={{
                items: [
                  { key: 'pwd', icon: <KeyOutlined />, label: '修改密码', onClick: () => setPwdOpen(true) },
                  { type: 'divider' },
                  { key: 'out', icon: <LogoutOutlined />, label: '退出登录', onClick: () => { logout(); nav('/login'); } },
                ],
              }}
            >
              <button className="user-chip" aria-label="个人账户菜单">
                <Avatar size={34} style={{ background: '#e8eee4', color: '#24543f', fontWeight: 600 }}>{me?.name.slice(-2)}</Avatar>
                <div className="user-text">
                  <div className="user-name">{me?.name}</div>
                  <div className="user-role">{me ? ROLE_LABEL[me.role] : ''}</div>
                </div>
                <DownOutlined className="user-caret" />
              </button>
            </Dropdown>
          </div>
        </Header>
        <Content className="app-content">
          <Outlet />
          <footer className="app-footer"><span>精仪约 · 高校实验室精密设备预约系统</span><span>共享仪器 · 服务科研</span></footer>
        </Content>
      </Layout>
      <Modal title="修改密码" open={pwdOpen} onOk={changePassword} onCancel={() => setPwdOpen(false)} okText="保存" destroyOnClose>
        <Form form={form} layout="vertical" preserve={false}>
          <Form.Item name="oldPassword" label="当前密码" rules={[{ required: true, message: '请输入当前密码' }]}>
            <Input.Password autoComplete="current-password" />
          </Form.Item>
          <Form.Item name="newPassword" label="新密码" rules={[{ required: true, min: 6, message: '至少 6 位' }]}>
            <Input.Password autoComplete="new-password" />
          </Form.Item>
          <Form.Item
            name="confirm"
            label="确认新密码"
            dependencies={['newPassword']}
            rules={[
              { required: true, message: '请再输入一次' },
              ({ getFieldValue }) => ({
                validator: (_, v) => (v === getFieldValue('newPassword') ? Promise.resolve() : Promise.reject(new Error('两次输入不一致'))),
              }),
            ]}
          >
            <Input.Password autoComplete="new-password" />
          </Form.Item>
        </Form>
      </Modal>
    </Layout>
  );
}
