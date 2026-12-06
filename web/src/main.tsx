import React from 'react';
import ReactDOM from 'react-dom/client';
import { App as AntApp, ConfigProvider } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import { BrowserRouter } from 'react-router-dom';
import App from './App';
import { AuthProvider } from './auth';
import './styles.css';

// 主题：克制的蓝色作为主色，浅灰背景、白色卡片、圆角
const theme = {
  token: {
    colorPrimary: '#2f5bea',
    colorInfo: '#2f5bea',
    colorSuccess: '#16a34a',
    colorWarning: '#d97706',
    colorError: '#dc2626',
    borderRadius: 8,
    colorBgLayout: '#f4f6fa',
    colorTextBase: '#1f2937',
    fontFamily: '"PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", -apple-system, BlinkMacSystemFont, sans-serif',
    fontSize: 14,
  },
  components: {
    Layout: { siderBg: '#ffffff', headerBg: '#ffffff', headerHeight: 60, headerPadding: '0 24px' },
    Menu: { itemBorderRadius: 8, itemMarginInline: 10, itemHeight: 40, groupTitleColor: '#9aa3b2', itemSelectedBg: '#eef2ff' },
    Card: { headerFontSize: 15 },
    Table: { headerBg: '#f8fafc', headerColor: '#4b5563' },
  },
};

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ConfigProvider locale={zhCN} theme={theme}>
      <AntApp>
        <BrowserRouter>
          <AuthProvider>
            <App />
          </AuthProvider>
        </BrowserRouter>
      </AntApp>
    </ConfigProvider>
  </React.StrictMode>,
);
