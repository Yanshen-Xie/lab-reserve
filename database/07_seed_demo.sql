-- =====================================================================
-- 07_seed_demo.sql：演示数据（院系、用户、实验室、设备、操作证）
-- 所有演示账号的初始密码都是 123456
-- =====================================================================

INSERT INTO department (code, name) VALUES
    ('ATC',  '分析测试中心'),
    ('MSE',  '材料科学与工程学院'),
    ('CHEM', '化学学院'),
    ('LIFE', '生命科学学院'),
    ('PHYS', '物理学院');

-- 用户：系统管理员 1 名、设备管理员 3 名、教师 4 名、学生 20 名
INSERT INTO app_user (account, name, role, dept_id, email, phone, password_hash)
SELECT u.account, u.name, u.role::user_role, d.dept_id, u.account || '@lab.example.edu.cn', u.phone,
       crypt('123456', gen_salt('bf', 8))
FROM (VALUES
    ('admin',    '周海宁', 'sys_admin', 'ATC',  '13800000001'),
    ('lab_chen', '陈立群', 'lab_admin', 'ATC',  '13800000011'),
    ('lab_wang', '王思远', 'lab_admin', 'ATC',  '13800000012'),
    ('lab_li',   '李婉清', 'lab_admin', 'LIFE', '13800000013'),
    ('T1001',    '林国栋', 'teacher',   'MSE',  '13900001001'),
    ('T1002',    '赵敏',   'teacher',   'CHEM', '13900001002'),
    ('T1003',    '孙浩然', 'teacher',   'LIFE', '13900001003'),
    ('T1004',    '郑雅文', 'teacher',   'PHYS', '13900001004'),
    ('24310101', '张一鸣', 'student',   'MSE',  '15000000101'),
    ('24310102', '刘思琪', 'student',   'MSE',  '15000000102'),
    ('24310103', '黄子轩', 'student',   'MSE',  '15000000103'),
    ('24310104', '吴佳怡', 'student',   'MSE',  '15000000104'),
    ('24310105', '徐浩宇', 'student',   'MSE',  '15000000105'),
    ('24320201', '马晓彤', 'student',   'CHEM', '15000000201'),
    ('24320202', '胡文博', 'student',   'CHEM', '15000000202'),
    ('24320203', '郭雨桐', 'student',   'CHEM', '15000000203'),
    ('24320204', '何俊杰', 'student',   'CHEM', '15000000204'),
    ('24320205', '高诗涵', 'student',   'CHEM', '15000000205'),
    ('24330301', '罗嘉豪', 'student',   'LIFE', '15000000301'),
    ('24330302', '梁欣然', 'student',   'LIFE', '15000000302'),
    ('24330303', '宋明哲', 'student',   'LIFE', '15000000303'),
    ('24330304', '谢可馨', 'student',   'LIFE', '15000000304'),
    ('24330305', '韩宇航', 'student',   'LIFE', '15000000305'),
    ('24340401', '唐若溪', 'student',   'PHYS', '15000000401'),
    ('24340402', '冯博文', 'student',   'PHYS', '15000000402'),
    ('24340403', '董雨萱', 'student',   'PHYS', '15000000403'),
    ('24340404', '程子豪', 'student',   'PHYS', '15000000404'),
    ('24340405', '曹思远', 'student',   'PHYS', '15000000405')
) AS u (account, name, role, dept, phone)
JOIN department d ON d.code = u.dept;

INSERT INTO lab (name, building, room, dept_id, manager_id)
SELECT l.name, l.building, l.room, d.dept_id, u.user_id
FROM (VALUES
    ('电子显微镜室',     '分析测试中心楼', 'A101', 'ATC',  'lab_chen'),
    ('材料表征实验室',   '材料楼',         'C112', 'MSE',  'lab_chen'),
    ('光谱分析实验室',   '分析测试中心楼', 'A203', 'ATC',  'lab_wang'),
    ('色谱质谱实验室',   '分析测试中心楼', 'A205', 'ATC',  'lab_wang'),
    ('生命科学公共平台', '生命科学楼',     'B301', 'LIFE', 'lab_li')
) AS l (name, building, room, dept, manager)
JOIN department d ON d.code = l.dept
JOIN app_user u ON u.account = l.manager;

INSERT INTO device_category (name, description) VALUES
    ('电子显微镜',   '扫描电镜、透射电镜、台式电镜'),
    ('扫描探针',     '原子力显微镜等扫描探针类仪器'),
    ('X 射线分析',   '粉末与单晶 X 射线衍射'),
    ('光谱仪器',     '核磁、红外、拉曼、紫外可见等'),
    ('色谱质谱',     '液相、气质联用、等离子体质谱'),
    ('生物成像与分析', '共聚焦显微镜、流式细胞仪'),
    ('热分析',       '热重、差示扫描量热');

INSERT INTO cert_type (code, name, description, max_level, validity_months) VALUES
    ('SAFE',  '实验室安全准入证', '进入公共平台的通用安全培训',           1, 24),
    ('EM',    '电子显微镜操作证', '初级可用台式电镜，中级可用场发射扫描电镜，高级可用透射电镜', 3, 24),
    ('XRAY',  '射线安全操作证',   '射线装置辐射防护培训与操作考核',       2, 12),
    ('SPEC',  '光谱仪器操作证',   '红外、拉曼、紫外为初级，核磁为中级',   2, 24),
    ('CHROM', '色谱质谱操作证',   '液相初级、气质中级、等离子体质谱高级', 3, 24),
    ('BIO',   '生物安全操作证',   '生物安全二级实验室准入',               2, 12),
    ('LASER', '激光安全证',       '三类及以上激光设备使用培训',           2, 24);

-- 设备：(资产号, 名称, 型号, 厂商, 分类, 实验室, 需审批, 步长, 最短, 最长, 提前天数, 原值, 购置日期, 说明)
INSERT INTO device (asset_no, name, model, manufacturer, category_id, lab_id, needs_approval,
                    slot_step_min, min_slot_min, max_slot_min, max_advance_days,
                    purchase_value, purchase_date, description)
SELECT v.asset_no, v.name, v.model, v.maker, c.category_id, l.lab_id, v.approval,
       v.step, v.min_m, v.max_m, v.adv, v.value, v.pdate::date, v.descr
FROM (VALUES
    ('ATC-EM-0001', '场发射扫描电子显微镜', 'SU8010', 'Hitachi', '电子显微镜', '电子显微镜室', false, 30, 60, 240, 14, 4200000.00, '2019-06-18', '冷场发射电子枪，配能谱仪，适用于纳米材料形貌与成分分析。'),
    ('ATC-EM-0002', '透射电子显微镜', 'JEM-2100F', 'JEOL', '电子显微镜', '电子显微镜室', true, 60, 120, 480, 21, 12800000.00, '2017-11-02', '200 kV 场发射透射电镜，支持高分辨成像、选区电子衍射与 STEM。'),
    ('ATC-EM-0003', '台式扫描电子显微镜', 'Phenom XL', 'Thermo Fisher', '电子显微镜', '电子显微镜室', false, 30, 30, 120, 7, 1350000.00, '2021-03-09', '操作简便，适合初学者快速观察样品表面形貌。'),
    ('ATC-SPM-0001', '原子力显微镜', 'Dimension Icon', 'Bruker', '扫描探针', '电子显微镜室', false, 30, 60, 240, 14, 3600000.00, '2020-09-15', '支持 ScanAsyst 智能成像、导电与力学模式。'),
    ('MSE-XRD-0001', 'X 射线粉末衍射仪', 'D8 ADVANCE', 'Bruker', 'X 射线分析', '材料表征实验室', false, 30, 30, 180, 14, 2100000.00, '2018-05-21', '铜靶，配 LYNXEYE 探测器，适用于物相鉴定与结构精修。'),
    ('MSE-XRD-0002', '单晶 X 射线衍射仪', 'D8 VENTURE', 'Bruker', 'X 射线分析', '材料表征实验室', true, 60, 120, 480, 21, 5600000.00, '2022-01-12', '双光源（Mo/Cu），用于单晶结构解析，长时间收集数据需审批。'),
    ('MSE-TA-0001', '同步热分析仪', 'STA 449 F5', 'NETZSCH', '热分析', '材料表征实验室', false, 60, 60, 480, 14, 860000.00, '2020-04-27', '同步测量热重与差示扫描量热，最高 1500 ℃。'),
    ('ATC-NMR-0001', '400 MHz 核磁共振波谱仪', 'AVANCE NEO 400', 'Bruker', '光谱仪器', '光谱分析实验室', false, 15, 15, 120, 7, 6500000.00, '2021-08-30', '配 BBFO 宽带探头和自动进样器，晚间开放长时间实验。'),
    ('ATC-IR-0001', '傅里叶变换红外光谱仪', 'Nicolet iS50', 'Thermo Fisher', '光谱仪器', '光谱分析实验室', false, 30, 30, 120, 7, 780000.00, '2019-10-11', '配 ATR 与漫反射附件，覆盖中红外到远红外。'),
    ('ATC-RAM-0001', '显微共焦拉曼光谱仪', 'LabRAM HR Evolution', 'Horiba', '光谱仪器', '光谱分析实验室', false, 30, 30, 180, 14, 2300000.00, '2020-12-03', '532/633/785 nm 三波长激光，支持面扫成像。'),
    ('ATC-UV-0001', '紫外可见近红外分光光度计', 'Cary 5000', 'Agilent', '光谱仪器', '光谱分析实验室', false, 30, 30, 120, 7, 690000.00, '2018-03-16', '175–3300 nm，配积分球，测漫反射与透射。'),
    ('ATC-LC-0001', '高效液相色谱仪', '1260 Infinity II', 'Agilent', '色谱质谱', '色谱质谱实验室', false, 30, 60, 360, 14, 520000.00, '2019-07-08', '四元泵、二极管阵列检测器，常规定量分析。'),
    ('ATC-GCMS-0001', '气相色谱-质谱联用仪', '8890-5977B', 'Agilent', '色谱质谱', '色谱质谱实验室', true, 30, 60, 360, 14, 1450000.00, '2021-05-19', '单四极杆质谱，配顶空进样器，挥发性有机物分析。'),
    ('ATC-ICP-0001', '电感耦合等离子体质谱仪', 'iCAP RQ', 'Thermo Fisher', '色谱质谱', '色谱质谱实验室', true, 60, 60, 240, 14, 3100000.00, '2022-06-01', '痕量元素与同位素分析，使用前须预约氩气与标样。'),
    ('LIFE-CLSM-0001', '激光扫描共聚焦显微镜', 'LSM 980', 'Zeiss', '生物成像与分析', '生命科学公共平台', false, 30, 60, 240, 14, 5200000.00, '2022-09-23', '配 Airyscan 2 超分辨模块与活细胞培养系统。'),
    ('LIFE-FCM-0001', '流式细胞仪', 'CytoFLEX S', 'Beckman Coulter', '生物成像与分析', '生命科学公共平台', false, 30, 30, 180, 7, 1680000.00, '2021-11-30', '四激光 13 色，适用于细胞表型与周期分析。')
) AS v (asset_no, name, model, maker, cat, lab, approval, step, min_m, max_m, adv, value, pdate, descr)
JOIN device_category c ON c.name = v.cat
JOIN lab l ON l.name = v.lab;

-- 技术参数
INSERT INTO device_param (device_id, param_name, param_value, unit, sort_order)
SELECT d.device_id, p.pname, p.pvalue, p.unit, p.ord
FROM (VALUES
    ('ATC-EM-0001', '加速电压', '0.5–30', 'kV', 1), ('ATC-EM-0001', '分辨率', '1.0（15 kV）', 'nm', 2),
    ('ATC-EM-0001', '放大倍数', '20–800000', '倍', 3), ('ATC-EM-0001', '能谱仪', 'Oxford X-Max 80', NULL, 4),
    ('ATC-EM-0002', '加速电压', '200', 'kV', 1), ('ATC-EM-0002', '点分辨率', '0.23', 'nm', 2),
    ('ATC-EM-0002', '线分辨率', '0.10', 'nm', 3), ('ATC-EM-0002', '样品倾转', '±25', '°', 4),
    ('ATC-EM-0003', '加速电压', '4.8–20', 'kV', 1), ('ATC-EM-0003', '分辨率', '< 10', 'nm', 2),
    ('ATC-EM-0003', '最大样品尺寸', '100 × 100', 'mm', 3),
    ('ATC-SPM-0001', '扫描范围', '90 × 90', 'μm', 1), ('ATC-SPM-0001', 'Z 向噪声', '< 30', 'pm', 2),
    ('ATC-SPM-0001', '工作模式', 'ScanAsyst / Tapping / PeakForce', NULL, 3),
    ('MSE-XRD-0001', '靶材', 'Cu Kα', NULL, 1), ('MSE-XRD-0001', '2θ 范围', '-110–168', '°', 2),
    ('MSE-XRD-0001', '最大功率', '3', 'kW', 3),
    ('MSE-XRD-0002', '光源', 'Mo / Cu 双微焦斑', NULL, 1), ('MSE-XRD-0002', '探测器', 'PHOTON III', NULL, 2),
    ('MSE-XRD-0002', '低温系统', '100–400', 'K', 3),
    ('MSE-TA-0001', '温度范围', '室温–1500', '℃', 1), ('MSE-TA-0001', '天平分辨率', '0.1', 'μg', 2),
    ('MSE-TA-0001', '升温速率', '0.001–50', 'K/min', 3),
    ('ATC-NMR-0001', '磁场强度', '9.4', 'T', 1), ('ATC-NMR-0001', '1H 频率', '400', 'MHz', 2),
    ('ATC-NMR-0001', '探头', 'BBFO 5 mm', NULL, 3), ('ATC-NMR-0001', '自动进样', '24 位', NULL, 4),
    ('ATC-IR-0001', '波数范围', '7800–350', 'cm⁻¹', 1), ('ATC-IR-0001', '分辨率', '0.09', 'cm⁻¹', 2),
    ('ATC-RAM-0001', '激光波长', '532 / 633 / 785', 'nm', 1), ('ATC-RAM-0001', '光谱分辨率', '≤ 0.65', 'cm⁻¹', 2),
    ('ATC-RAM-0001', '空间分辨率', '横向 ≤ 1', 'μm', 3),
    ('ATC-UV-0001', '波长范围', '175–3300', 'nm', 1), ('ATC-UV-0001', '光度准确度', '±0.00016', 'Abs', 2),
    ('ATC-LC-0001', '最大压力', '600', 'bar', 1), ('ATC-LC-0001', '检测器', 'DAD 190–950 nm', NULL, 2),
    ('ATC-GCMS-0001', '质量范围', '1.6–1050', 'u', 1), ('ATC-GCMS-0001', '柱温箱', '室温+4–450', '℃', 2),
    ('ATC-ICP-0001', '质量范围', '4–290', 'u', 1), ('ATC-ICP-0001', '检出限', 'ppt 级', NULL, 2),
    ('LIFE-CLSM-0001', '激光线', '405 / 488 / 561 / 639', 'nm', 1), ('LIFE-CLSM-0001', '超分辨', 'Airyscan 2，120', 'nm', 2),
    ('LIFE-CLSM-0001', '活细胞系统', '37 ℃ / 5% CO₂', NULL, 3),
    ('LIFE-FCM-0001', '激光器', '405 / 488 / 561 / 638', 'nm', 1), ('LIFE-FCM-0001', '荧光通道', '13', '色', 2),
    ('LIFE-FCM-0001', '上样速度', '10–240', 'μL/min', 3)
) AS p (asset, pname, pvalue, unit, ord)
JOIN device d ON d.asset_no = p.asset;

-- 资质要求
INSERT INTO device_requirement (device_id, cert_type_id, min_level)
SELECT d.device_id, c.cert_type_id, r.lvl
FROM (VALUES
    ('ATC-EM-0001', 'SAFE', 1), ('ATC-EM-0001', 'EM', 2),
    ('ATC-EM-0002', 'SAFE', 1), ('ATC-EM-0002', 'EM', 3),
    ('ATC-EM-0003', 'SAFE', 1), ('ATC-EM-0003', 'EM', 1),
    ('ATC-SPM-0001', 'SAFE', 1), ('ATC-SPM-0001', 'EM', 2),
    ('MSE-XRD-0001', 'SAFE', 1), ('MSE-XRD-0001', 'XRAY', 1),
    ('MSE-XRD-0002', 'SAFE', 1), ('MSE-XRD-0002', 'XRAY', 2),
    ('MSE-TA-0001', 'SAFE', 1),
    ('ATC-NMR-0001', 'SAFE', 1), ('ATC-NMR-0001', 'SPEC', 2),
    ('ATC-IR-0001', 'SAFE', 1), ('ATC-IR-0001', 'SPEC', 1),
    ('ATC-RAM-0001', 'SAFE', 1), ('ATC-RAM-0001', 'SPEC', 1), ('ATC-RAM-0001', 'LASER', 1),
    ('ATC-UV-0001', 'SAFE', 1), ('ATC-UV-0001', 'SPEC', 1),
    ('ATC-LC-0001', 'SAFE', 1), ('ATC-LC-0001', 'CHROM', 1),
    ('ATC-GCMS-0001', 'SAFE', 1), ('ATC-GCMS-0001', 'CHROM', 2),
    ('ATC-ICP-0001', 'SAFE', 1), ('ATC-ICP-0001', 'CHROM', 3),
    ('LIFE-CLSM-0001', 'SAFE', 1), ('LIFE-CLSM-0001', 'BIO', 1), ('LIFE-CLSM-0001', 'LASER', 1),
    ('LIFE-FCM-0001', 'SAFE', 1), ('LIFE-FCM-0001', 'BIO', 1)
) AS r (asset, cert, lvl)
JOIN device d ON d.asset_no = r.asset
JOIN cert_type c ON c.code = r.cert;

-- 开放时间：默认工作日 08:00–22:00、周六 09:00–17:00；核磁每天开放到 24:00；透射电镜与单晶衍射仅工作日 08:00–20:00
INSERT INTO device_open_hours (device_id, weekday, open_time, close_time)
SELECT d.device_id, w.wd,
       CASE WHEN d.asset_no = 'ATC-NMR-0001' THEN '08:00'
            WHEN w.wd = 6 THEN '09:00' ELSE '08:00' END::time,
       CASE WHEN d.asset_no = 'ATC-NMR-0001' THEN '24:00'
            WHEN d.asset_no IN ('ATC-EM-0002', 'MSE-XRD-0002') THEN '20:00'
            WHEN w.wd = 6 THEN '17:00' ELSE '22:00' END::time
FROM device d
CROSS JOIN generate_series(1, 7) AS w (wd)
WHERE w.wd <= 5
   OR (w.wd = 6 AND d.asset_no NOT IN ('ATC-EM-0002', 'MSE-XRD-0002'))
   OR (w.wd = 7 AND d.asset_no = 'ATC-NMR-0001');

-- 持证情况：按学院分配，签发于 200 天前；个别证书即将到期或已到期，用于演示有效期判断
INSERT INTO user_cert (user_id, cert_type_id, level, issued_at, expires_at)
SELECT u.user_id, c.cert_type_id, x.lvl,
       now() - interval '200 days',
       now() - interval '200 days' + make_interval(months => c.validity_months)
FROM (VALUES
    -- 教师
    ('T1001', 'SAFE', 1), ('T1001', 'EM', 3), ('T1001', 'XRAY', 2),
    ('T1002', 'SAFE', 1), ('T1002', 'SPEC', 2), ('T1002', 'CHROM', 3), ('T1002', 'LASER', 1),
    ('T1003', 'SAFE', 1), ('T1003', 'BIO', 2), ('T1003', 'LASER', 2),
    ('T1004', 'SAFE', 1), ('T1004', 'EM', 2), ('T1004', 'SPEC', 1), ('T1004', 'LASER', 1), ('T1004', 'XRAY', 1),
    -- 材料学院
    ('24310101', 'SAFE', 1), ('24310101', 'EM', 2), ('24310101', 'XRAY', 1),
    ('24310102', 'SAFE', 1), ('24310102', 'EM', 2), ('24310102', 'XRAY', 2),
    ('24310103', 'SAFE', 1), ('24310103', 'EM', 1), ('24310103', 'XRAY', 1),
    ('24310104', 'SAFE', 1), ('24310104', 'EM', 3),
    ('24310105', 'SAFE', 1), ('24310105', 'XRAY', 1),
    -- 化学学院
    ('24320201', 'SAFE', 1), ('24320201', 'SPEC', 2), ('24320201', 'CHROM', 1),
    ('24320202', 'SAFE', 1), ('24320202', 'SPEC', 1), ('24320202', 'CHROM', 2), ('24320202', 'LASER', 1),
    ('24320203', 'SAFE', 1), ('24320203', 'SPEC', 2), ('24320203', 'CHROM', 2),
    ('24320204', 'SAFE', 1), ('24320204', 'CHROM', 1),
    ('24320205', 'SAFE', 1), ('24320205', 'SPEC', 1),
    -- 生命科学学院
    ('24330301', 'SAFE', 1), ('24330301', 'BIO', 1), ('24330301', 'LASER', 1),
    ('24330302', 'SAFE', 1), ('24330302', 'BIO', 2), ('24330302', 'LASER', 1),
    ('24330303', 'SAFE', 1), ('24330303', 'BIO', 1),
    ('24330304', 'SAFE', 1), ('24330304', 'BIO', 1), ('24330304', 'SPEC', 1),
    ('24330305', 'SAFE', 1),
    -- 物理学院
    ('24340401', 'SAFE', 1), ('24340401', 'EM', 1), ('24340401', 'SPEC', 1), ('24340401', 'LASER', 1),
    ('24340402', 'SAFE', 1), ('24340402', 'EM', 2), ('24340402', 'XRAY', 1),
    ('24340403', 'SAFE', 1), ('24340403', 'SPEC', 2),
    ('24340404', 'SAFE', 1), ('24340404', 'EM', 1),
    ('24340405', 'SAFE', 1)
) AS x (account, cert, lvl)
JOIN app_user u ON u.account = x.account
JOIN cert_type c ON c.code = x.cert;

-- 两张即将到期 / 已到期的证书（射线证有效期 12 个月）
UPDATE user_cert SET issued_at = now() - interval '355 days', expires_at = now() + interval '10 days'
WHERE user_id = (SELECT user_id FROM app_user WHERE account = '24310105')
  AND cert_type_id = (SELECT cert_type_id FROM cert_type WHERE code = 'XRAY');
UPDATE user_cert SET issued_at = now() - interval '765 days', expires_at = now() - interval '35 days'
WHERE user_id = (SELECT user_id FROM app_user WHERE account = '24340404')
  AND cert_type_id = (SELECT cert_type_id FROM cert_type WHERE code = 'EM');
