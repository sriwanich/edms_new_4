import React, { useState, useMemo, useEffect, Suspense } from 'react';
import { DocumentItem, User } from '../../types';
import { 
  FileText, Eye, Inbox, Send, FileSpreadsheet, TrendingUp, AlertTriangle, 
  ShieldAlert, BarChart3, PieChart, Filter, CheckCircle2, 
  Building2, Lock, FileCheck, Activity, Calendar, Zap, Paperclip
} from 'lucide-react';
import { motion } from 'motion/react';

const ReactECharts = React.lazy(() => import('echarts-for-react'));
const ChartFallback = () => (
  <div className="w-full h-full flex items-center justify-center rounded-lg bg-[var(--bg-elevated)]/60 animate-pulse text-xs text-[var(--text-muted)]">
    กำลังแสดงผลกราฟ...
  </div>
);

interface Props {
  documents: DocumentItem[];
  user?: User;
  onCreateDoc: (type?: 'inbox' | 'outbox' | 'admin', prefillData?: Partial<DocumentItem>) => void;
  onViewDoc: (doc: DocumentItem) => void;
  enabledFeatures?: Record<string, boolean>;
}

export default function Overview({ documents, user, onCreateDoc, onViewDoc, enabledFeatures }: Props) {
  const [selectedYear, setSelectedYear] = useState<string>('all');
  const [selectedType, setSelectedType] = useState<string>('all');

  const showInbox = !enabledFeatures || enabledFeatures.inbox !== false;
  const showOutbox = !enabledFeatures || enabledFeatures.outbox !== false;
  const showAdmin = !enabledFeatures || enabledFeatures.admin_docs !== false;

  const [inboxPage, setInboxPage] = useState<number>(0);
  const [outboxPage, setOutboxPage] = useState<number>(0);
  const [adminPage, setAdminPage] = useState<number>(0);
  const [activeTab, setActiveTab] = useState<'inbox' | 'outbox' | 'admin'>(
    showInbox ? 'inbox' : (showOutbox ? 'outbox' : 'admin')
  );

  // Available Years
  const availableYears = useMemo(() => {
    const years = Array.from(new Set(documents.map(d => d.year).filter(Boolean)));
    years.sort((a, b) => b.localeCompare(a));
    return years;
  }, [documents]);

  // Filtered Documents
  const filteredDocs = useMemo(() => {
    return documents.filter(doc => {
      if (doc.type === 'inbox' && !showInbox) return false;
      if (doc.type === 'outbox' && !showOutbox) return false;
      if (doc.type === 'admin' && !showAdmin) return false;
      const matchYear = selectedYear === 'all' || doc.year === selectedYear;
      const matchType = selectedType === 'all' || doc.type === selectedType;
      return matchYear && matchType;
    });
  }, [documents, selectedYear, selectedType, showInbox, showOutbox, showAdmin]);

  const totalCount = filteredDocs.length;

  // Filtered Documents Categorization
  const categorizedDocs = useMemo(() => {
    const inbox: DocumentItem[] = [];
    const outbox: DocumentItem[] = [];
    const admin: DocumentItem[] = [];

    filteredDocs.forEach(doc => {
      if (doc.type === 'inbox') inbox.push(doc);
      else if (doc.type === 'outbox') outbox.push(doc);
      else if (doc.type === 'admin') admin.push(doc);
    });

    return { inbox, outbox, admin };
  }, [filteredDocs]);

  const { inbox: inboxDocsList, outbox: outboxDocsList, admin: adminDocsList } = categorizedDocs;

  // For compatibility with any direct references to these variables
  const inboxDocs = inboxDocsList;
  const outboxDocs = outboxDocsList;
  const adminDocs = adminDocsList;

  const itemsPerPage = 5;

  const paginatedInboxDocs = useMemo(() => {
    return inboxDocsList.slice(inboxPage * itemsPerPage, (inboxPage + 1) * itemsPerPage);
  }, [inboxDocsList, inboxPage]);

  const paginatedOutboxDocs = useMemo(() => {
    return outboxDocsList.slice(outboxPage * itemsPerPage, (outboxPage + 1) * itemsPerPage);
  }, [outboxDocsList, outboxPage]);

  const paginatedAdminDocs = useMemo(() => {
    return adminDocsList.slice(adminPage * itemsPerPage, (adminPage + 1) * itemsPerPage);
  }, [adminDocsList, adminPage]);

  const activeDocs = useMemo(() => {
    if (activeTab === 'inbox') return paginatedInboxDocs;
    if (activeTab === 'outbox') return paginatedOutboxDocs;
    return paginatedAdminDocs;
  }, [activeTab, paginatedInboxDocs, paginatedOutboxDocs, paginatedAdminDocs]);

  const activeTotalCount = useMemo(() => {
    if (activeTab === 'inbox') return inboxDocsList.length;
    if (activeTab === 'outbox') return outboxDocsList.length;
    return adminDocsList.length;
  }, [activeTab, inboxDocsList, outboxDocsList, adminDocsList]);

  const activePage = useMemo(() => {
    if (activeTab === 'inbox') return inboxPage;
    if (activeTab === 'outbox') return outboxPage;
    return adminPage;
  }, [activeTab, inboxPage, outboxPage, adminPage]);

  const setActivePage = (page: number) => {
    if (activeTab === 'inbox') setInboxPage(page);
    else if (activeTab === 'outbox') setOutboxPage(page);
    else setAdminPage(page);
  };

  useEffect(() => {
    const totalPages = Math.ceil(inboxDocsList.length / itemsPerPage);
    if (inboxPage >= totalPages && totalPages > 0) {
      setInboxPage(totalPages - 1);
    }
  }, [inboxDocsList, inboxPage]);

  useEffect(() => {
    const totalPages = Math.ceil(outboxDocsList.length / itemsPerPage);
    if (outboxPage >= totalPages && totalPages > 0) {
      setOutboxPage(totalPages - 1);
    }
  }, [outboxDocsList, outboxPage]);

  useEffect(() => {
    const totalPages = Math.ceil(adminDocsList.length / itemsPerPage);
    if (adminPage >= totalPages && totalPages > 0) {
      setAdminPage(totalPages - 1);
    }
  }, [adminDocsList, adminPage]);

  // Urgent & Secrecy
  const topUrgentDocs = filteredDocs.filter(d => d.priority === 'ด่วนที่สุด');
  const highUrgentDocs = filteredDocs.filter(d => d.priority === 'ด่วนมาก');
  const urgentCount = topUrgentDocs.length + highUrgentDocs.length;
  
  const confidentialDocs = filteredDocs.filter(d => d.secrecy && d.secrecy !== 'ปกติ');
  const confidentialCount = confidentialDocs.length;

  // Sub Category breakdown
  const circularCount = outboxDocs.filter(d => d.isCircular).length;
  const ordersCount = adminDocs.filter(d => d.category === 'order').length;
  const announcementsCount = adminDocs.filter(d => d.category === 'announcement').length;
  const certificatesCount = adminDocs.filter(d => d.category === 'certificate').length;

  // Department Workload Distribution
  const deptStats = useMemo(() => {
    const map: Record<string, number> = {};
    filteredDocs.forEach(d => {
      const dept = d.department && d.department.trim() !== '' ? d.department : 'ไม่ระบุกลุ่มงาน';
      map[dept] = (map[dept] || 0) + 1;
    });

    const items = Object.entries(map).map(([name, count]) => ({
      name,
      count,
      percent: totalCount > 0 ? Math.round((count / totalCount) * 100) : 0
    }));

    items.sort((a, b) => b.count - a.count);
    return items;
  }, [filteredDocs, totalCount]);

  // Priority Breakdown
  const priorityStats = useMemo(() => {
    const normal = filteredDocs.filter(d => !d.priority || d.priority === 'ปกติ').length;
    const urgent = filteredDocs.filter(d => d.priority === 'ด่วน').length;
    const veryUrgent = filteredDocs.filter(d => d.priority === 'ด่วนมาก').length;
    const topUrgent = filteredDocs.filter(d => d.priority === 'ด่วนที่สุด').length;

    return {
      normal,
      urgent,
      veryUrgent,
      topUrgent,
      pNormal: totalCount > 0 ? Math.round((normal / totalCount) * 100) : 0,
      pUrgent: totalCount > 0 ? Math.round((urgent / totalCount) * 100) : 0,
      pVeryUrgent: totalCount > 0 ? Math.round((veryUrgent / totalCount) * 100) : 0,
      pTopUrgent: totalCount > 0 ? Math.round((topUrgent / totalCount) * 100) : 0,
    };
  }, [filteredDocs, totalCount]);

  // Monthly Trend Data for Recharts
  const monthlyTrendData = useMemo(() => {
    const months = [
      'ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.',
      'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'
    ];

    const data = months.map((month) => ({
      name: month,
      'หนังสือรับ': 0,
      'หนังสือส่ง': 0,
      'งานธุรการ': 0,
      'รวมทั้งหมด': 0
    }));

    filteredDocs.forEach(doc => {
      let monthIndex = -1;
      if (doc.registerDate) {
        const parts = doc.registerDate.split('-');
        if (parts.length >= 2) {
          monthIndex = parseInt(parts[1], 10) - 1;
        }
      }
      if ((monthIndex < 0 || monthIndex > 11) && doc.date) {
        const parts = doc.date.split('-');
        if (parts.length >= 2) {
          monthIndex = parseInt(parts[1], 10) - 1;
        } else {
          const slashParts = doc.date.split('/');
          if (slashParts.length >= 2) {
            monthIndex = parseInt(slashParts[1], 10) - 1;
          }
        }
      }

      if (monthIndex >= 0 && monthIndex < 12) {
        if (doc.type === 'inbox') data[monthIndex]['หนังสือรับ'] += 1;
        else if (doc.type === 'outbox') data[monthIndex]['หนังสือส่ง'] += 1;
        else if (doc.type === 'admin') data[monthIndex]['งานธุรการ'] += 1;
        data[monthIndex]['รวมทั้งหมด'] += 1;
      }
    });

    return data;
  }, [filteredDocs]);

  // Priority Distribution for Recharts
  const priorityChartData = useMemo(() => {
    const categories = ['ปกติ', 'ด่วน', 'ด่วนมาก', 'ด่วนที่สุด'];
    return categories.map(cat => {
      const docsInCat = filteredDocs.filter(d => (d.priority || 'ปกติ') === cat);
      return {
        name: cat,
        'หนังสือรับ': docsInCat.filter(d => d.type === 'inbox').length,
        'หนังสือส่ง': docsInCat.filter(d => d.type === 'outbox').length,
        'งานธุรการ': docsInCat.filter(d => d.type === 'admin').length,
      };
    });
  }, [filteredDocs]);

  // Status Distribution for Recharts
  const statusChartData = useMemo(() => {
    const map: Record<string, number> = {};
    filteredDocs.forEach(d => {
      const status = d.status || 'ลงทะเบียน';
      map[status] = (map[status] || 0) + 1;
    });
    return Object.entries(map).map(([name, value]) => ({
      name,
      value
    }));
  }, [filteredDocs]);

  const STATUS_COLORS: Record<string, string> = {
    'ลงทะเบียน': '#3b82f6',     // blue
    'เสนอผู้บริหาร': '#f59e0b',   // amber
    'ส่งต่อกลุ่มงาน': '#8b5cf6',   // violet
    'เสร็จสิ้น': '#10b981',       // emerald
    'default': '#64748b'        // slate
  };

  // --- APACHE ECHARTS CONFIGURATIONS ---
  const monthlyTrendOption = useMemo(() => {
    return {
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'cross', label: { backgroundColor: '#334155' } },
        backgroundColor: 'rgba(15, 23, 42, 0.9)',
        borderColor: 'rgba(255, 255, 255, 0.15)',
        textStyle: { color: '#f8fafc', fontSize: 12 },
        borderRadius: 12,
        padding: 10
      },
      legend: {
        data: ['หนังสือรับ', 'หนังสือส่ง', 'งานธุรการ'].filter(name => {
          if (name === 'หนังสือรับ' && !showInbox) return false;
          if (name === 'หนังสือส่ง' && !showOutbox) return false;
          if (name === 'งานธุรการ' && !showAdmin) return false;
          return true;
        }),
        textStyle: { color: '#94a3b8', fontSize: 11, fontWeight: 600 },
        bottom: 0
      },
      grid: { left: '2%', right: '3%', bottom: '14%', top: '8%', containLabel: true },
      xAxis: {
        type: 'category',
        boundaryGap: false,
        data: monthlyTrendData.map(d => d.name),
        axisLine: { lineStyle: { color: 'rgba(148, 163, 184, 0.2)' } },
        axisLabel: { color: '#94a3b8', fontSize: 11, fontWeight: 600 }
      },
      yAxis: {
        type: 'value',
        axisLine: { show: false },
        splitLine: { lineStyle: { color: 'rgba(148, 163, 184, 0.1)', type: 'dashed' } },
        axisLabel: { color: '#94a3b8', fontSize: 11, fontWeight: 600 }
      },
      series: [
        showInbox && {
          name: 'หนังสือรับ',
          type: 'line',
          smooth: 0.35,
          symbolSize: 6,
          lineStyle: { width: 3, color: '#3b82f6' },
          itemStyle: { color: '#3b82f6' },
          areaStyle: {
            color: {
              type: 'linear', x: 0, y: 0, x2: 0, y2: 1,
              colorStops: [{ offset: 0, color: 'rgba(59, 130, 246, 0.35)' }, { offset: 1, color: 'rgba(59, 130, 246, 0.02)' }]
            }
          },
          data: monthlyTrendData.map(d => d['หนังสือรับ'])
        },
        showOutbox && {
          name: 'หนังสือส่ง',
          type: 'line',
          smooth: 0.35,
          symbolSize: 6,
          lineStyle: { width: 3, color: '#10b981' },
          itemStyle: { color: '#10b981' },
          areaStyle: {
            color: {
              type: 'linear', x: 0, y: 0, x2: 0, y2: 1,
              colorStops: [{ offset: 0, color: 'rgba(16, 185, 129, 0.35)' }, { offset: 1, color: 'rgba(16, 185, 129, 0.02)' }]
            }
          },
          data: monthlyTrendData.map(d => d['หนังสือส่ง'])
        },
        showAdmin && {
          name: 'งานธุรการ',
          type: 'line',
          smooth: 0.35,
          symbolSize: 6,
          lineStyle: { width: 3, color: '#8b5cf6' },
          itemStyle: { color: '#8b5cf6' },
          areaStyle: {
            color: {
              type: 'linear', x: 0, y: 0, x2: 0, y2: 1,
              colorStops: [{ offset: 0, color: 'rgba(139, 92, 246, 0.35)' }, { offset: 1, color: 'rgba(139, 92, 246, 0.02)' }]
            }
          },
          data: monthlyTrendData.map(d => d['งานธุรการ'])
        }
      ].filter(Boolean)
    };
  }, [monthlyTrendData, showInbox, showOutbox, showAdmin]);

  const priorityEChartsOption = useMemo(() => {
    return {
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        backgroundColor: 'rgba(15, 23, 42, 0.9)',
        borderColor: 'rgba(255, 255, 255, 0.15)',
        textStyle: { color: '#f8fafc', fontSize: 12 },
        borderRadius: 12
      },
      legend: {
        data: ['หนังสือรับ', 'หนังสือส่ง', 'งานธุรการ'].filter(name => {
          if (name === 'หนังสือรับ' && !showInbox) return false;
          if (name === 'หนังสือส่ง' && !showOutbox) return false;
          if (name === 'งานธุรการ' && !showAdmin) return false;
          return true;
        }),
        textStyle: { color: '#94a3b8', fontSize: 11, fontWeight: 600 },
        bottom: 0
      },
      grid: { left: '2%', right: '2%', bottom: '15%', top: '8%', containLabel: true },
      xAxis: {
        type: 'category',
        data: priorityChartData.map(d => d.name),
        axisLine: { lineStyle: { color: 'rgba(148, 163, 184, 0.2)' } },
        axisLabel: { color: '#94a3b8', fontSize: 11, fontWeight: 700 }
      },
      yAxis: {
        type: 'value',
        axisLine: { show: false },
        splitLine: { lineStyle: { color: 'rgba(148, 163, 184, 0.1)', type: 'dashed' } },
        axisLabel: { color: '#94a3b8', fontSize: 11, fontWeight: 600 }
      },
      series: [
        showInbox && {
          name: 'หนังสือรับ',
          type: 'bar',
          stack: 'total',
          emphasis: { focus: 'series' },
          itemStyle: { color: '#3b82f6' },
          data: priorityChartData.map(d => d['หนังสือรับ'])
        },
        showOutbox && {
          name: 'หนังสือส่ง',
          type: 'bar',
          stack: 'total',
          emphasis: { focus: 'series' },
          itemStyle: { color: '#10b981' },
          data: priorityChartData.map(d => d['หนังสือส่ง'])
        },
        showAdmin && {
          name: 'งานธุรการ',
          type: 'bar',
          stack: 'total',
          emphasis: { focus: 'series' },
          itemStyle: { color: '#8b5cf6', borderRadius: [4, 4, 0, 0] },
          data: priorityChartData.map(d => d['งานธุรการ'])
        }
      ].filter(Boolean)
    };
  }, [priorityChartData, showInbox, showOutbox, showAdmin]);

  const statusEChartsOption = useMemo(() => {
    return {
      tooltip: {
        trigger: 'item',
        backgroundColor: 'rgba(15, 23, 42, 0.9)',
        borderColor: 'rgba(255, 255, 255, 0.15)',
        textStyle: { color: '#f8fafc', fontSize: 12 },
        formatter: '{b}: <b>{c} ฉบับ</b> ({d}%)',
        borderRadius: 12
      },
      series: [
        {
          name: 'สถานะความคืบหน้า',
          type: 'pie',
          radius: ['52%', '78%'],
          center: ['50%', '50%'],
          avoidLabelOverlap: true,
          itemStyle: {
            borderRadius: 8,
            borderColor: 'rgba(255, 255, 255, 0.08)',
            borderWidth: 2
          },
          label: { show: false },
          emphasis: {
            scale: true,
            scaleSize: 6,
            label: {
              show: true,
              fontSize: 12,
              fontWeight: 'bold',
              color: 'var(--text-primary)'
            }
          },
          data: statusChartData.map(s => ({
            name: s.name,
            value: s.value,
            itemStyle: { color: STATUS_COLORS[s.name] || STATUS_COLORS['default'] }
          }))
        }
      ]
    };
  }, [statusChartData]);

  const getPriorityBadge = (priority: string) => {
    if (priority === 'ปกติ') return null;
    let color = '';
    if (priority === 'ด่วนที่สุด') color = 'text-red-400 border-red-400/30 bg-red-400/10';
    else if (priority === 'ด่วนมาก') color = 'text-orange-400 border-orange-400/30 bg-orange-400/10';
    else color = 'text-amber-400 border-amber-400/30 bg-amber-400/10';
    
    return (
      <span className={`text-[0.7rem] px-1.5 py-0.5 rounded border ${color} ml-2 whitespace-nowrap inline-flex items-center gap-1 font-medium`}>
        {priority === 'ด่วนที่สุด' && <Zap className="w-3 h-3 text-red-400" />}
        {priority}
      </span>
    );
  };

  const getPriorityBadgeDashboard = (priority: string) => {
    let color = '';
    const cleanPriority = (priority || 'ปกติ').trim();
    if (cleanPriority === 'ด่วนที่สุด') color = 'text-red-600 border-red-500/20 bg-red-500/10 dark:text-red-400';
    else if (cleanPriority === 'ด่วนมาก') color = 'text-orange-600 border-orange-500/20 bg-orange-500/10 dark:text-orange-400';
    else if (cleanPriority === 'ด่วน') color = 'text-amber-600 border-amber-500/20 bg-amber-500/10 dark:text-amber-400';
    else color = 'text-[var(--text-secondary)] border-[var(--border-light)] bg-[var(--bg-elevated)]';
    
    return (
      <span className={`text-[11px] px-2 py-0.5 rounded-md border ${color} whitespace-nowrap inline-flex items-center gap-1 font-medium`}>
        {cleanPriority === 'ด่วนที่สุด' && <Zap className="w-3 h-3 text-red-500 dark:text-red-400" />}
        {cleanPriority}
      </span>
    );
  };

  return (
    <motion.div 
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.3 }}
      className="space-y-5 lg:space-y-6 pb-8"
    >
      {/* 1. Quick Registration Actions */}
      {(showInbox || showOutbox || showAdmin) && (
        <div className="bg-[var(--bg-card)] border border-[var(--border-light)] rounded-[10px] p-5">
          <div className="flex items-center justify-between gap-3 mb-4">
            <h2 className="text-sm font-semibold text-[var(--text-primary)]">ทางลัดลงทะเบียนเอกสาร</h2>
            <span className="text-xs text-[var(--text-muted)] hidden sm:inline">เลือกประเภทงานที่ต้องการบันทึก</span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {showInbox && (
              <button
                type="button"
                onClick={() => onCreateDoc('inbox')}
                className="flex items-center gap-3 p-3.5 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)] hover:border-[var(--border-medium)] hover:bg-[var(--bg-elevated)] transition-colors duration-150 text-left cursor-pointer"
              >
                <Inbox className="w-4 h-4 text-[var(--text-primary)] shrink-0" />
                <div className="min-w-0">
                  <div className="font-medium text-sm text-[var(--text-primary)] truncate">รับหนังสือใหม่</div>
                  <div className="text-xs text-[var(--text-secondary)] truncate">บันทึกและจำแนกเรื่องเข้าหน่วยงาน</div>
                </div>
              </button>
            )}

            {showOutbox && (
              <button
                type="button"
                onClick={() => onCreateDoc('outbox')}
                className="flex items-center gap-3 p-3.5 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)] hover:border-[var(--border-medium)] hover:bg-[var(--bg-elevated)] transition-colors duration-150 text-left cursor-pointer"
              >
                <Send className="w-4 h-4 text-[var(--text-primary)] shrink-0" />
                <div className="min-w-0">
                  <div className="font-medium text-sm text-[var(--text-primary)] truncate">ส่งหนังสือออก</div>
                  <div className="text-xs text-[var(--text-secondary)] truncate">จัดส่งเอกสารออก / ลงทะเบียนเวียน</div>
                </div>
              </button>
            )}

            {showAdmin && (
              <button
                type="button"
                onClick={() => onCreateDoc('admin')}
                className="flex items-center gap-3 p-3.5 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)] hover:border-[var(--border-medium)] hover:bg-[var(--bg-elevated)] transition-colors duration-150 text-left cursor-pointer"
              >
                <FileCheck className="w-4 h-4 text-[var(--text-primary)] shrink-0" />
                <div className="min-w-0">
                  <div className="font-medium text-sm text-[var(--text-primary)] truncate">สร้างคำสั่ง / ประกาศ</div>
                  <div className="text-xs text-[var(--text-secondary)] truncate">ออกเลขรับรองและเอกสารธุรการ</div>
                </div>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Executive Header Bar */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 pb-2 border-b border-[var(--border-light)]">
        <div>
          <h1 className="text-2xl font-semibold text-[var(--text-primary)] tracking-tight">
            ภาพรวมและสถิติสารบรรณ
          </h1>
          <p className="text-sm text-[var(--text-secondary)] mt-1">
            สถิติการรับ-ส่งเอกสาร ระดับความเร่งด่วน และสถานะการดำเนินงานของสำนักงาน
          </p>
        </div>

        {/* Filters & Primary Action */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-2 h-9 px-3 bg-[var(--bg-card)] border border-[var(--border-light)] rounded-lg text-sm">
            <Calendar className="w-3.5 h-3.5 text-[var(--text-muted)]" />
            <span className="text-[var(--text-secondary)] text-xs">ปี พ.ศ.</span>
            <select 
              value={selectedYear} 
              onChange={(e) => setSelectedYear(e.target.value)}
              className="bg-transparent text-[var(--text-primary)] text-xs font-medium focus:outline-none cursor-pointer"
            >
              <option value="all">ทั้งหมด</option>
              {availableYears.map(yr => (
                <option key={yr} value={yr}>{yr}</option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-2 h-9 px-3 bg-[var(--bg-card)] border border-[var(--border-light)] rounded-lg text-sm">
            <Filter className="w-3.5 h-3.5 text-[var(--text-muted)]" />
            <span className="text-[var(--text-secondary)] text-xs">ระบบงาน</span>
            <select 
              value={selectedType} 
              onChange={(e) => setSelectedType(e.target.value)}
              className="bg-transparent text-[var(--text-primary)] text-xs font-medium focus:outline-none cursor-pointer"
            >
              <option value="all">ทั้งหมด</option>
              {showInbox && <option value="inbox">รับ</option>}
              {showOutbox && <option value="outbox">ส่ง</option>}
              {showAdmin && <option value="admin">ธุรการ</option>}
            </select>
          </div>

          {(showInbox || showOutbox || showAdmin) && (
            <button 
              onClick={() => {
                if (showInbox) onCreateDoc('inbox');
                else if (showOutbox) onCreateDoc('outbox');
                else if (showAdmin) onCreateDoc('admin');
              }}
              className="h-9 inline-flex items-center justify-center gap-2 px-4 rounded-lg text-sm font-medium bg-[var(--primary-color)] text-[var(--primary-foreground)] hover:opacity-90 transition-opacity whitespace-nowrap shrink-0 cursor-pointer"
            >
              <FileText className="w-4 h-4 shrink-0" />
              <span>ลงทะเบียนเอกสาร</span>
            </button>
          )}
        </div>
      </div>

      {/* KPI Highlight Cards (Tabular Numerals, Flat 1px Borders) */}
      {(() => {
        const activeCardsCount = 2 + (showInbox ? 1 : 0) + (showOutbox ? 1 : 0) + (showAdmin ? 1 : 0);
        const gridColsClass = 
          activeCardsCount === 5 ? 'lg:grid-cols-5' :
          activeCardsCount === 4 ? 'lg:grid-cols-4' :
          activeCardsCount === 3 ? 'lg:grid-cols-3' :
          'lg:grid-cols-2';
        return (
          <div className={`grid grid-cols-1 sm:grid-cols-2 ${gridColsClass} gap-3`}>
            {/* Metric 1: Total Docs */}
            <div className="bg-[var(--bg-card)] border border-[var(--border-light)] rounded-[10px] p-5 flex flex-col justify-between">
              <div className="flex items-center justify-between mb-3">
                <span className="text-xs font-medium text-[var(--text-secondary)]">เอกสารรวมทั้งหมด</span>
                <FileSpreadsheet className="w-4 h-4 text-[var(--text-muted)]" />
              </div>
              <div className="text-3xl font-semibold font-mono tabular-nums text-[var(--text-primary)] tracking-tight flex items-baseline gap-1.5">
                {totalCount.toLocaleString('th-TH')}
                <span className="text-xs font-sans font-normal text-[var(--text-muted)]">ฉบับ</span>
              </div>
              <div className="mt-2 text-xs text-[var(--text-muted)]">
                ฐานข้อมูลเอกสารรวมขององค์กร
              </div>
            </div>

            {/* Metric 2: Inbox Docs */}
            {showInbox && (
              <div className="bg-[var(--bg-card)] border border-[var(--border-light)] rounded-[10px] p-5 flex flex-col justify-between">
                <div className="flex items-center justify-between mb-3">
                  <span className="text-xs font-medium text-[var(--text-secondary)]">หนังสือรับ</span>
                  <Inbox className="w-4 h-4 text-[var(--text-muted)]" />
                </div>
                <div className="text-3xl font-semibold font-mono tabular-nums text-[var(--text-primary)] tracking-tight flex items-baseline gap-1.5">
                  {inboxDocs.length.toLocaleString('th-TH')}
                  <span className="text-xs font-sans font-normal text-[var(--text-muted)]">ฉบับ</span>
                </div>
                <div className="mt-2 text-xs text-[var(--text-muted)] tabular-nums">
                  {totalCount > 0 ? Math.round((inboxDocs.length / totalCount) * 100) : 0}% ของทั้งหมด · {inboxDocs.filter(d => d.status === 'เสนอผู้บริหาร').length} เสนอผู้บริหาร
                </div>
              </div>
            )}

            {/* Metric 3: Outbox Docs */}
            {showOutbox && (
              <div className="bg-[var(--bg-card)] border border-[var(--border-light)] rounded-[10px] p-5 flex flex-col justify-between">
                <div className="flex items-center justify-between mb-3">
                  <span className="text-xs font-medium text-[var(--text-secondary)]">หนังสือส่ง</span>
                  <Send className="w-4 h-4 text-[var(--text-muted)]" />
                </div>
                <div className="text-3xl font-semibold font-mono tabular-nums text-[var(--text-primary)] tracking-tight flex items-baseline gap-1.5">
                  {outboxDocs.length.toLocaleString('th-TH')}
                  <span className="text-xs font-sans font-normal text-[var(--text-muted)]">ฉบับ</span>
                </div>
                <div className="mt-2 text-xs text-[var(--text-muted)] tabular-nums">
                  {totalCount > 0 ? Math.round((outboxDocs.length / totalCount) * 100) : 0}% ของทั้งหมด · {circularCount} หนังสือเวียน
                </div>
              </div>
            )}

            {/* Metric 4: Admin Docs */}
            {showAdmin && (
              <div className="bg-[var(--bg-card)] border border-[var(--border-light)] rounded-[10px] p-5 flex flex-col justify-between">
                <div className="flex items-center justify-between mb-3">
                  <span className="text-xs font-medium text-[var(--text-secondary)]">งานธุรการ / คำสั่ง</span>
                  <FileCheck className="w-4 h-4 text-[var(--text-muted)]" />
                </div>
                <div className="text-3xl font-semibold font-mono tabular-nums text-[var(--text-primary)] tracking-tight flex items-baseline gap-1.5">
                  {adminDocs.length.toLocaleString('th-TH')}
                  <span className="text-xs font-sans font-normal text-[var(--text-muted)]">ฉบับ</span>
                </div>
                <div className="mt-2 text-xs text-[var(--text-muted)] tabular-nums">
                  คำสั่ง {ordersCount} · ประกาศ {announcementsCount}
                </div>
              </div>
            )}

            {/* Metric 5: Urgent & Confidential */}
            <div className="bg-[var(--bg-card)] border border-[var(--border-light)] rounded-[10px] p-5 flex flex-col justify-between">
              <div className="flex items-center justify-between mb-3">
                <span className="text-xs font-medium text-red-600 dark:text-red-400">ด่วนมาก / ชั้นลับ</span>
                <ShieldAlert className="w-4 h-4 text-red-600 dark:text-red-400" />
              </div>
              <div className="text-3xl font-semibold font-mono tabular-nums text-[var(--text-primary)] tracking-tight flex items-baseline gap-1.5">
                {urgentCount.toLocaleString('th-TH')}
                <span className="text-xs font-sans font-normal text-[var(--text-muted)]">ฉบับ</span>
              </div>
              <div className="mt-2 text-xs text-[var(--text-muted)] tabular-nums">
                ด่วนพิเศษ {urgentCount} · ชั้นลับ {confidentialCount}
              </div>
            </div>
          </div>
        );
      })()}

      {/* Analytics Visual Grid: Data Visualization Dashboard */}
      <div className="space-y-5 mt-6">
        
        {/* Row 1: Document Flow Trends & Urgency/Priority Matrix */}
        <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
          
          {/* Chart 1: Document Flow Trend AreaChart (2/3 width on desktop) */}
          <div className="bg-[var(--bg-card)] border border-[var(--border-light)] rounded-[10px] p-5 lg:p-6 hover:border-[var(--border-medium)] transition-colors xl:col-span-2 flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between gap-3 mb-5 pb-4 border-b border-[var(--border-light)]">
                <div className="flex items-center gap-2.5">
                  <TrendingUp className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
                  <div>
                    <h3 className="text-sm font-semibold text-[var(--text-primary)] tracking-tight">แนวโน้มการไหลดิจิทัล (Document Flow Trends)</h3>
                    <p className="text-xs text-[var(--text-secondary)] mt-0.5">กราฟแสดงปริมาณการบันทึกเอกสารสะสมในแต่ละเดือน</p>
                  </div>
                </div>
                <span className="text-[11px] font-medium text-[var(--text-secondary)] bg-[var(--bg-elevated)] px-2.5 py-1 rounded-md border border-[var(--border-light)] font-mono tabular-nums shrink-0">
                  {selectedYear === 'all' ? 'ทุกปีงบประมาณ' : `ปีงบประมาณ ${selectedYear}`}
                </span>
              </div>

              {/* Chart container */}
              <div className="w-full h-[300px] mt-2 relative">
                {totalCount === 0 ? (
                  <div className="absolute inset-0 flex items-center justify-center text-[var(--text-muted)] text-sm font-medium">
                    ไม่มีข้อมูลเอกสารสำหรับแสดงกราฟแนวโน้ม
                  </div>
                ) : (
                  <Suspense fallback={<ChartFallback />}>
                    <ReactECharts
                      option={monthlyTrendOption}
                      style={{ height: '100%', width: '100%' }}
                      opts={{ renderer: 'canvas' }}
                    />
                  </Suspense>
                )}
              </div>
            </div>

            {/* Custom Interactive Legend with Live Percentages */}
            <div className="mt-4 pt-3 border-t border-[var(--border-light)] flex flex-wrap gap-3 items-center justify-between text-xs text-[var(--text-secondary)]">
              <span className="font-medium">สัดส่วนตามประเภท</span>
              <div className="flex flex-wrap items-center gap-4 tabular-nums font-mono">
                {showInbox && (
                  <div className="flex items-center gap-1.5 text-[var(--text-primary)] font-medium">
                    <span className="w-2 h-2 rounded-sm bg-[#3b82f6]" />
                    <span>หนังสือรับ {totalCount > 0 ? Math.round((inboxDocs.length / totalCount) * 100) : 0}%</span>
                  </div>
                )}
                {showOutbox && (
                  <div className="flex items-center gap-1.5 text-[var(--text-primary)] font-medium">
                    <span className="w-2 h-2 rounded-sm bg-[#10b981]" />
                    <span>หนังสือส่ง {totalCount > 0 ? Math.round((outboxDocs.length / totalCount) * 100) : 0}%</span>
                  </div>
                )}
                {showAdmin && (
                  <div className="flex items-center gap-1.5 text-[var(--text-primary)] font-medium">
                    <span className="w-2 h-2 rounded-sm bg-[#8b5cf6]" />
                    <span>งานธุรการ {totalCount > 0 ? Math.round((adminDocs.length / totalCount) * 100) : 0}%</span>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Chart 2: Priority Breakdown BarChart (1/3 width on desktop) */}
          <div className="bg-[var(--bg-card)] border border-[var(--border-light)] rounded-[10px] p-5 lg:p-6 hover:border-[var(--border-medium)] transition-colors flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between mb-5 pb-4 border-b border-[var(--border-light)]">
                <div className="flex items-center gap-2.5">
                  <BarChart3 className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
                  <div>
                    <h3 className="text-sm font-semibold text-[var(--text-primary)] tracking-tight">จำแนกตามความด่วน</h3>
                    <p className="text-xs text-[var(--text-secondary)] mt-0.5">ปริมาณความด่วนแยกประเภทหนังสือ</p>
                  </div>
                </div>
              </div>

              {/* BarChart Container */}
              <div className="w-full h-[230px] relative">
                {totalCount === 0 ? (
                  <div className="absolute inset-0 flex items-center justify-center text-[var(--text-muted)] text-sm font-medium">
                    ไม่มีข้อมูลเอกสาร
                  </div>
                ) : (
                  <Suspense fallback={<ChartFallback />}>
                    <ReactECharts
                      option={priorityEChartsOption}
                      style={{ height: '100%', width: '100%' }}
                      opts={{ renderer: 'canvas' }}
                    />
                  </Suspense>
                )}
              </div>
            </div>

            {/* Quick Summary list of priority numbers */}
            <div className="mt-4 pt-3 border-t border-[var(--border-light)] flex items-center justify-between text-xs">
              <span className="text-[var(--text-secondary)] flex items-center gap-1.5 font-medium">
                <Lock className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                <span>หนังสือลับพิเศษ:</span>
              </span>
              <span className="font-mono tabular-nums font-medium text-amber-600 dark:text-amber-400 bg-amber-500/10 px-2.5 py-1 rounded-md border border-amber-500/20">
                {confidentialCount} ชั้นความลับ
              </span>
            </div>
          </div>
        </div>

        {/* Row 2: Department Workload & Status Lifecycle Progression */}
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          
          {/* Chart 3: Department Workload (Horizontal BarChart) */}
          <div className="bg-[var(--bg-card)] border border-[var(--border-light)] rounded-[10px] p-5 lg:p-6 hover:border-[var(--border-medium)] transition-colors flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between gap-3 mb-5 pb-4 border-b border-[var(--border-light)]">
                <div className="flex items-center gap-2.5">
                  <Building2 className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
                  <div>
                    <h3 className="text-sm font-semibold text-[var(--text-primary)] tracking-tight">ปริมาณงานแยกตามกลุ่มงาน</h3>
                    <p className="text-xs text-[var(--text-secondary)] mt-0.5">วิเคราะห์สัดส่วนภาระงานของแต่ละฝ่ายงาน</p>
                  </div>
                </div>
                <span className="text-xs font-medium text-[var(--text-muted)] font-mono tabular-nums shrink-0">
                  {deptStats.length} กลุ่มปฏิบัติ
                </span>
              </div>

              {/* Workload list & Mini Bar simulation */}
              <div className="space-y-4 max-h-[230px] overflow-y-auto pr-1 custom-scrollbar">
                {deptStats.slice(0, 5).map((dept, idx) => (
                  <div key={idx} className="group/item">
                    <div className="flex justify-between text-xs font-medium mb-1.5">
                      <span className="text-[var(--text-primary)] truncate max-w-[240px]" title={dept.name}>
                        <span className="font-mono tabular-nums text-[var(--text-muted)] mr-1">{idx + 1}.</span>
                        {dept.name}
                      </span>
                      <span className="font-mono tabular-nums text-[var(--text-secondary)] shrink-0">{dept.count} ฉบับ ({dept.percent}%)</span>
                    </div>
                    <div className="w-full bg-[var(--bg-elevated)] h-2 rounded-full overflow-hidden border border-[var(--border-light)]">
                      <div 
                        className="bg-[var(--primary-color)] h-full rounded-full transition-all duration-500" 
                        style={{ width: `${dept.percent}%` }} 
                      />
                    </div>
                  </div>
                ))}
                {deptStats.length === 0 && (
                  <div className="text-center py-10 text-xs text-[var(--text-muted)] font-medium">
                    ไม่มีข้อมูลการกระจายงานของกลุ่มงาน
                  </div>
                )}
              </div>
            </div>

            <div className="mt-5 pt-3 border-t border-[var(--border-light)] flex items-center justify-between text-xs text-[var(--text-secondary)]">
              <span>กลุ่มงานที่รับหนังสือสูงสุด:</span>
              <span className="font-medium text-[var(--text-primary)] truncate max-w-[220px] bg-[var(--bg-elevated)] px-2.5 py-1 rounded-md border border-[var(--border-light)]">
                {deptStats.length > 0 ? deptStats[0].name : '-'}
              </span>
            </div>
          </div>

          {/* Chart 4: Status Lifecycle Progression Donut Chart */}
          <div className="bg-[var(--bg-card)] border border-[var(--border-light)] rounded-[10px] p-5 lg:p-6 hover:border-[var(--border-medium)] transition-colors flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between mb-5 pb-4 border-b border-[var(--border-light)]">
                <div className="flex items-center gap-2.5">
                  <PieChart className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
                  <div>
                    <h3 className="text-sm font-semibold text-[var(--text-primary)] tracking-tight">สถานะความคืบหน้า (Lifecycle Progression)</h3>
                    <p className="text-xs text-[var(--text-secondary)] mt-0.5">ติดตามขั้นตอนการเดินสารบรรณและการจัดการ SLA</p>
                  </div>
                </div>
              </div>

              {/* Donut chart layout */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-center">
                
                {/* Pie chart frame */}
                <div className="w-full h-[180px] relative flex items-center justify-center">
                  {statusChartData.length === 0 ? (
                    <div className="text-[var(--text-muted)] text-xs font-medium">ไม่มีข้อมูลขั้นตอน</div>
                  ) : (
                    <Suspense fallback={<ChartFallback />}>
                      <ReactECharts
                        option={statusEChartsOption}
                        style={{ height: '100%', width: '100%' }}
                        opts={{ renderer: 'canvas' }}
                      />
                    </Suspense>
                  )}
                  {/* Central Text inside donut */}
                  <div className="absolute flex flex-col items-center justify-center pointer-events-none">
                    <span className="text-[10px] uppercase tracking-wider text-[var(--text-muted)] font-medium">ทั้งหมด</span>
                    <span className="text-xl font-semibold font-mono tabular-nums text-[var(--text-primary)] leading-none mt-0.5">{totalCount}</span>
                  </div>
                </div>

                {/* Legend panel */}
                <div className="space-y-1.5 max-h-[180px] overflow-y-auto pr-1 custom-scrollbar">
                  {statusChartData.map((status, index) => {
                    const color = STATUS_COLORS[status.name] || STATUS_COLORS['default'];
                    const percent = totalCount > 0 ? Math.round((status.value / totalCount) * 100) : 0;
                    return (
                      <div key={index} className="flex items-center justify-between text-xs p-1.5 rounded-md hover:bg-[var(--bg-elevated)] transition-colors">
                        <div className="flex items-center gap-2 truncate max-w-[140px]" title={status.name}>
                          <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: color }} />
                          <span className="font-medium text-[var(--text-secondary)] truncate">{status.name}</span>
                        </div>
                        <span className="font-mono tabular-nums font-medium text-[var(--text-primary)] shrink-0">
                          {status.value} ({percent}%)
                        </span>
                      </div>
                    );
                  })}
                  {statusChartData.length === 0 && (
                    <div className="text-center text-xs text-[var(--text-muted)] py-10 font-medium">ไม่มีข้อมูลสถานะ</div>
                  )}
                </div>

              </div>
            </div>

            <div className="mt-4 pt-3 border-t border-[var(--border-light)] flex items-center justify-between text-xs text-[var(--text-secondary)]">
              <span>สถานะดำเนินงานหลัก:</span>
              <div className="flex items-center gap-1.5 font-medium font-mono tabular-nums text-emerald-600 dark:text-emerald-400 bg-emerald-500/10 px-2.5 py-1 rounded-md border border-emerald-500/20">
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                <span>เสร็จสิ้น {filteredDocs.filter(d => d.status === 'เสร็จสิ้น').length} เรื่อง</span>
              </div>
            </div>
          </div>

        </div>

      </div>

      {/* Main Table View: Recent Tab */}
      <div className="bg-[var(--bg-card)] border border-[var(--border-light)] rounded-[10px] overflow-hidden flex flex-col mt-6">
        <div className="px-5 py-4 border-b border-[var(--border-light)] flex flex-col md:flex-row md:items-center justify-between gap-4 bg-[var(--bg-card)]">
          <div className="flex items-center gap-2.5">
            <FileText className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
            <div>
              <h3 className="text-sm font-semibold text-[var(--text-primary)] tracking-tight">
                หนังสือราชการล่าสุด
              </h3>
              <p className="text-xs text-[var(--text-secondary)] mt-0.5">แบ่งตามประเภทสารบรรณหลัก · แสดงผลหน้าละ 5 รายการ</p>
            </div>
          </div>

          {/* Monochrome Segmented Switcher */}
          <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-[var(--bg-elevated)] border border-[var(--border-light)] rounded-[10px]">
            {showInbox && (
              <button
                type="button"
                onClick={() => setActiveTab('inbox')}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer tabular-nums ${
                  activeTab === 'inbox'
                    ? 'bg-[var(--primary-color)] text-[var(--primary-foreground)]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-card)]'
                }`}
              >
                หนังสือรับเข้า ({inboxDocsList.length})
              </button>
            )}
            {showOutbox && (
              <button
                type="button"
                onClick={() => setActiveTab('outbox')}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer tabular-nums ${
                  activeTab === 'outbox'
                    ? 'bg-[var(--primary-color)] text-[var(--primary-foreground)]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-card)]'
                }`}
              >
                หนังสือส่งออก ({outboxDocsList.length})
              </button>
            )}
            {showAdmin && (
              <button
                type="button"
                onClick={() => setActiveTab('admin')}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer tabular-nums ${
                  activeTab === 'admin'
                    ? 'bg-[var(--primary-color)] text-[var(--primary-foreground)]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-card)]'
                }`}
              >
                คำสั่ง & ประกาศ ({adminDocsList.length})
              </button>
            )}
          </div>
        </div>
        
        {/* Mobile View: list of items as cards */}
        <div className="block md:hidden divide-y divide-[var(--border-light)] max-h-[500px] overflow-y-auto custom-scrollbar">
          {activeDocs.map((row) => (
            <div key={row.id} className="p-4 space-y-2.5 hover:bg-[var(--bg-elevated)]/60 transition-colors">
              <div className="flex items-start justify-between gap-2">
                <span className="text-xs font-mono tabular-nums text-[var(--text-primary)] bg-[var(--bg-elevated)] px-2 py-0.5 rounded-md border border-[var(--border-light)] font-medium">
                  {row.docNumber}
                </span>
                {row.receiveNumber && (
                  <span className="text-xs font-mono tabular-nums text-[var(--text-secondary)] bg-[var(--bg-elevated)] px-2 py-0.5 rounded-md border border-[var(--border-light)]">
                    รับ: {row.receiveNumber}
                  </span>
                )}
              </div>
              <div>
                <h4 className="text-sm font-medium text-[var(--text-primary)] leading-relaxed line-clamp-2">
                  {row.title}
                </h4>
                <div className="mt-2 flex items-center gap-2 flex-wrap text-xs text-[var(--text-muted)]">
                  {getPriorityBadgeDashboard(row.priority)}
                  <span aria-hidden="true">·</span>
                  <span>
                    {row.type === 'inbox' ? 'หนังสือรับ' : row.type === 'outbox' ? 'หนังสือส่ง' : 'งานธุรการ'}
                  </span>
                </div>
              </div>
              <div className="flex items-center justify-between text-xs text-[var(--text-secondary)] pt-2.5 border-t border-[var(--border-light)]">
                <div className="truncate pr-4">
                  <span className="text-[var(--text-muted)]">
                    {row.type === 'inbox' ? 'จาก: ' : row.type === 'outbox' ? 'ถึง: ' : 'ประเภท: '}
                  </span>
                  <span className="font-medium text-[var(--text-primary)] ml-1">
                    {row.type === 'inbox' ? row.from : row.type === 'outbox' ? row.to : (row.category === 'order' ? 'คำสั่ง' : row.category === 'announcement' ? 'ประกาศ' : 'หนังสือรับรอง')}
                  </span>
                </div>
                <button 
                  onClick={() => onViewDoc(row)}
                  className="flex items-center gap-1.5 px-2.5 py-1.5 text-xs text-[var(--text-primary)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-secondary)] rounded-lg transition-colors shrink-0 font-medium border border-[var(--border-light)] cursor-pointer"
                >
                  <Eye className="w-3.5 h-3.5" />
                  <span>เปิดดู</span>
                </button>
              </div>
            </div>
          ))}
          {activeDocs.length === 0 && (
            <div className="p-10 text-center text-[var(--text-muted)] text-sm">ไม่พบข้อมูลหนังสือในหมวดหมู่นี้</div>
          )}
        </div>

        {/* Desktop View: Table */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full border-collapse min-w-[800px]">
            <thead>
              <tr className="bg-[var(--bg-secondary)] border-b border-[var(--border-light)] text-xs text-[var(--text-secondary)] font-medium">
                <th className="py-3 px-4 text-center whitespace-nowrap w-[180px]">
                  {activeTab === 'admin' ? 'เลขที่คำสั่ง/ประกาศ' : 'เลขรับ/ที่หนังสือ'}
                </th>
                <th className="py-3 px-4 text-left min-w-[280px]">ชื่อเรื่องหนังสือ</th>
                <th className="py-3 px-4 text-center whitespace-nowrap w-[130px]">ความเร่งด่วน</th>
                <th className="py-3 px-4 text-center whitespace-nowrap w-[200px]">
                  {activeTab === 'inbox' ? 'จากผู้ส่ง' : activeTab === 'outbox' ? 'ถึงผู้รับ' : 'หมวดหมู่ย่อย'}
                </th>
                <th className="py-3 px-4 text-center whitespace-nowrap w-[180px]">กลุ่มปฏิบัติงาน</th>
                <th className="py-3 px-4 text-center whitespace-nowrap w-[100px]">การจัดการ</th>
              </tr>
            </thead>
            <tbody className="text-[13px] divide-y divide-[var(--border-light)]">
              {activeDocs.map((row) => (
                <tr 
                  key={row.id} 
                  className="hover:bg-[var(--bg-elevated)]/60 transition-colors group"
                >
                  <td className="py-3.5 px-4 text-center align-middle">
                    <div className="font-medium text-[var(--text-primary)] font-mono tabular-nums text-xs">
                      {row.docNumber}
                    </div>
                    {row.receiveNumber && (
                      <div className="text-[11px] text-[var(--text-muted)] font-mono tabular-nums mt-0.5">
                        เลขรับ: {row.receiveNumber}
                      </div>
                    )}
                  </td>
                  <td className="py-3.5 px-4 text-left align-middle leading-relaxed pr-6">
                    <button
                      type="button"
                      onClick={() => onViewDoc(row)}
                      className="font-medium text-[var(--text-primary)] hover:underline text-left cursor-pointer"
                    >
                      {row.title}
                    </button>
                    <div className="mt-1 flex items-center gap-1.5 text-xs text-[var(--text-muted)]">
                      <span>{row.type === 'inbox' ? 'หนังสือรับ' : row.type === 'outbox' ? 'หนังสือส่ง' : 'งานธุรการ'}</span>
                      {row.attachments && row.attachments.length > 0 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="inline-flex items-center gap-1 font-mono tabular-nums" title={`${row.attachments.length} ไฟล์แนบ`}>
                            <Paperclip className="w-3 h-3 shrink-0" />
                            <span>{row.attachments.length}</span>
                          </span>
                        </>
                      )}
                    </div>
                  </td>
                  <td className="py-3.5 px-4 text-center align-middle">
                    <div className="flex flex-col items-center gap-1 justify-center">
                      {getPriorityBadgeDashboard(row.priority)}
                    </div>
                  </td>
                  <td className="py-3.5 px-4 text-center align-middle text-xs text-[var(--text-secondary)]">
                    {row.type === 'inbox' ? (
                      <span className="font-medium text-[var(--text-primary)]">{row.from || '—'}</span>
                    ) : row.type === 'outbox' ? (
                      <span className="font-medium text-[var(--text-primary)]">{row.to || '—'}</span>
                    ) : (
                      <span className="font-medium text-[var(--text-primary)]">
                        {row.category === 'order' ? 'คำสั่ง' : row.category === 'announcement' ? 'ประกาศ' : 'หนังสือรับรอง'}
                      </span>
                    )}
                  </td>
                  <td className="py-3.5 px-4 text-center align-middle text-xs text-[var(--text-secondary)]">
                    {row.department ? (
                      <span className="text-xs text-[var(--text-secondary)]">{row.department}</span>
                    ) : (
                      <span className="text-[var(--text-muted)]">—</span>
                    )}
                  </td>
                  <td className="py-3.5 px-4 text-center align-middle">
                    <div className="flex items-center justify-center">
                      <button 
                        onClick={() => onViewDoc(row)}
                        className="p-2 text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] rounded-lg transition-colors border border-transparent hover:border-[var(--border-light)] cursor-pointer"
                        title="ดูรายละเอียดเอกสาร"
                      >
                        <Eye className="w-4 h-4" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
              {activeDocs.length === 0 && (
                <tr>
                  <td colSpan={6} className="p-14 text-center text-[var(--text-muted)] text-sm">
                    ไม่พบข้อมูลเอกสารในส่วนนี้
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* Dynamic Pagination Controls Footer */}
        {(() => {
          const totalPages = Math.ceil(activeTotalCount / itemsPerPage);
          if (totalPages <= 1) return null;

          return (
            <div className="flex items-center justify-between px-5 py-3.5 bg-[var(--bg-secondary)] border-t border-[var(--border-light)] text-xs text-[var(--text-secondary)]">
              <span className="tabular-nums">
                แสดงรายการที่ <strong className="text-[var(--text-primary)]">{activePage * itemsPerPage + 1}</strong> - <strong className="text-[var(--text-primary)]">{Math.min((activePage + 1) * itemsPerPage, activeTotalCount)}</strong> จากทั้งหมด <strong className="text-[var(--text-primary)]">{activeTotalCount}</strong> รายการ
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setActivePage(Math.max(0, activePage - 1))}
                  disabled={activePage === 0}
                  className="px-3 py-1.5 rounded-lg border border-[var(--border-light)] hover:bg-[var(--bg-elevated)] disabled:opacity-40 transition-colors cursor-pointer font-medium bg-[var(--bg-card)] text-[var(--text-primary)]"
                >
                  ก่อนหน้า
                </button>
                <span className="font-mono tabular-nums font-medium text-[var(--text-primary)]">
                  {activePage + 1} / {totalPages}
                </span>
                <button
                  type="button"
                  onClick={() => setActivePage(Math.min(totalPages - 1, activePage + 1))}
                  disabled={activePage >= totalPages - 1}
                  className="px-3 py-1.5 rounded-lg border border-[var(--border-light)] hover:bg-[var(--bg-elevated)] disabled:opacity-40 transition-colors cursor-pointer font-medium bg-[var(--bg-card)] text-[var(--text-primary)]"
                >
                  ถัดไป
                </button>
              </div>
            </div>
          );
        })()}
      </div>
    </motion.div>
  );
}
