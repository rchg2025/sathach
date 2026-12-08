import { useState, useEffect, useMemo, useCallback } from 'react';
import axios from 'axios';
import toast from 'react-hot-toast';
import { API_BASE_URL } from '../config';
import { formatDateTimeDisplay, formatDateDisplay, formatDateWithDayOfWeek } from "../utils/dateUtils";
import AdminLayout from '../components/AdminLayout';
import ConfirmModal from '../components/ConfirmModal';
import { removeAccents } from '../utils/stringUtils';
import { Calendar, MapPin, Clock, CheckCircle, XCircle, Car, Map, List, Grid, Download, Search, Filter, ClipboardList, Edit, Trash2, Printer, RotateCcw, Info, RefreshCw } from 'lucide-react';
import * as XLSX from 'xlsx';
import Select from 'react-select';
import { useLocation } from 'react-router-dom';
import { Pagination } from '../components/Pagination';
import { useDebounce } from '../hooks/useDebounce';
import { useSmartPolling } from '../hooks/useSmartPolling';

const CountdownTimer = ({ targetDate }: { targetDate: Date }) => {
  const [timeLeft, setTimeLeft] = useState('');

  useEffect(() => {
    const calculateTimeLeft = () => {
      const difference = targetDate.getTime() - new Date().getTime();
      if (difference <= 0) {
        return 'Đang mở đăng ký';
      }

      const days = Math.floor(difference / (1000 * 60 * 60 * 24));
      const hours = Math.floor((difference / (1000 * 60 * 60)) % 24);
      const minutes = Math.floor((difference / 1000 / 60) % 60);
      const seconds = Math.floor((difference / 1000) % 60);

      let result = 'Sắp mở (Còn ';
      if (days > 0) result += `${days} ngày `;
      if (hours > 0 || days > 0) result += `${hours} giờ `;
      if (minutes > 0 || hours > 0 || days > 0) result += `${minutes} phút `;
      result += `${seconds} giây)`;
      
      return result;
    };

    setTimeLeft(calculateTimeLeft());

    const timer = setInterval(() => {
      setTimeLeft(calculateTimeLeft());
    }, 1000);

    return () => clearInterval(timer);
  }, [targetDate]);

  return <span>{timeLeft}</span>;
};

const TrainingRegistration = () => {
  const location = useLocation();
  const queryParams = new URLSearchParams(location.search);
  const initialGround = queryParams.get('groundId') || '';
  const initialViewMode = (queryParams.get('view') as 'GRID' | 'LIST' | 'ALLOCATE') || 'GRID';

  const [sessions, setSessions] = useState<any[]>([]);
  const [allSessions, setAllSessions] = useState<any[]>([]);
  const [myRegistrations, setMyRegistrations] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  // Admin / Manager features
  const [viewMode, setViewMode] = useState<'GRID' | 'LIST' | 'ALLOCATE'>(initialViewMode);
  const [editModal, setEditModal] = useState<any>({ isOpen: false, reg: null, newVehicle: '' });
  const [searchTerm, setSearchTerm] = useState('');
  const debouncedSearchTerm = useDebounce(searchTerm, 200);
  const [filterFromDate, setFilterFromDate] = useState(queryParams.get('fromDate') || queryParams.get('date') || '');
  const [filterToDate, setFilterToDate] = useState(queryParams.get('toDate') || queryParams.get('date') || '');
  const [filterUserId, setFilterUserId] = useState(queryParams.get('userId') || '');
  const [filterGround, setFilterGround] = useState(initialGround);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [lastUpdated, setLastUpdated] = useState('');

  const [printingRegistrations, setPrintingRegistrations] = useState<any[]>([]);

  const [currentPage, setCurrentPage] = useState(1);
  const itemsPerPage = 20;

  // Tab for Xe đã đăng ký (UPCOMING: Đợt sắp thi sát hạch, PAST: Đợt đã sát hạch)
  const [regTab, setRegTab] = useState<'UPCOMING' | 'PAST'>('UPCOMING');

  useEffect(() => {
    setCurrentPage(1);
  }, [searchTerm, filterFromDate, filterToDate, filterUserId, filterGround, viewMode]);

  // Allocation state
  const [users, setUsers] = useState<any[]>([]);
  const [allocateSessionId, setAllocateSessionId] = useState<number | null>(null);
  const [allocateVehicle, setAllocateVehicle] = useState<string>('');
  const [allocateUserId, setAllocateUserId] = useState<number | null>(null);

  // Dialog state
  const [confirmDialog, setConfirmDialog] = useState<{
    isOpen: boolean;
    title: string;
    message: string;
    onConfirm: () => void;
  }>({
    isOpen: false,
    title: '',
    message: '',
    onConfirm: () => {}
  });

  const user = JSON.parse(localStorage.getItem('user') || '{}');
  const isAdmin = user.role === 'ADMIN' || user.role === 'MANAGER';
  const isSuperAdmin = user.role === 'ADMIN' || user.username === 'quantri' || user.email === 'nguyenluyen@nsg.edu.vn';

  const fetchData = useCallback(async (isAutoRefresh = false, manual = false) => {
    try {
      if (!isAutoRefresh && !manual) setLoading(true);
      if (manual) setIsRefreshing(true);
      const upcomingParam = viewMode === 'GRID' ? '?upcomingOnly=true' : '';
      const [sessionsRes, myRegRes] = await Promise.all([
        axios.get(`${API_BASE_URL}/api/training-registrations/sessions${upcomingParam}`),
        axios.get(`${API_BASE_URL}/api/training-registrations/my-registrations?userId=${user.id}`)
      ]);
      
      // Lọc bỏ những ngày đã qua theo múi giờ local của người dùng
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      const upcomingSessions = sessionsRes.data.filter((session: any) => {
        const sessionDate = new Date(session.date);
        sessionDate.setHours(0, 0, 0, 0);
        return sessionDate.getTime() >= today.getTime();
      });

      // Sắp xếp các ca đã đóng (hết suất hoặc hết giờ) xuống dưới cùng
      const now = new Date();
      upcomingSessions.sort((a: any, b: any) => {
        const closeTimeA = a.registrationEndTime ? new Date(a.registrationEndTime) : null;
        const closeTimeB = b.registrationEndTime ? new Date(b.registrationEndTime) : null;

        const vehiclesA = (a.vehicles || '').split(',').map((v: string) => v.trim()).filter(Boolean);
        const regsA = a.registrations || [];
        const isFullA = vehiclesA.length > 0 && vehiclesA.every((v: string) => regsA.some((r: any) => r.vehicle === v));
        const isTimeExpiredA = closeTimeA ? now > closeTimeA : false;
        const isClosedA = isTimeExpiredA || isFullA;

        const vehiclesB = (b.vehicles || '').split(',').map((v: string) => v.trim()).filter(Boolean);
        const regsB = b.registrations || [];
        const isFullB = vehiclesB.length > 0 && vehiclesB.every((v: string) => regsB.some((r: any) => r.vehicle === v));
        const isTimeExpiredB = closeTimeB ? now > closeTimeB : false;
        const isClosedB = isTimeExpiredB || isFullB;

        if (isClosedA !== isClosedB) {
          return isClosedA ? 1 : -1;
        }

        // Cùng trạng thái thì sắp xếp theo ngày tập tăng dần
        const dateA = new Date(a.date).getTime();
        const dateB = new Date(b.date).getTime();
        if (dateA !== dateB) return dateA - dateB;
        return (a.id || 0) - (b.id || 0);
      });

      setSessions(upcomingSessions);
      setAllSessions(sessionsRes.data);
      setMyRegistrations(myRegRes.data);
      setLastUpdated(new Date().toLocaleTimeString('vi-VN', { hour12: false }));
    } catch (err) {
      console.error(err);
      if (!isAutoRefresh) toast.error('Không thể tải danh sách đợt tập xe');
    } finally {
      if (!isAutoRefresh && !manual) setLoading(false);
      if (manual) setIsRefreshing(false);
    }
  }, [viewMode, user.id]);

  const fetchUsers = useCallback(async () => {
    try {
      const res = await axios.get(`${API_BASE_URL}/api/manager/users`);
      setUsers(res.data);
    } catch (err) {
      console.error(err);
      toast.error('Không thể tải danh sách người dùng');
    }
  }, []);

  useEffect(() => {
    if ((viewMode === 'ALLOCATE' || viewMode === 'LIST') && users.length === 0) {
      fetchUsers();
    }
  }, [viewMode, users.length, fetchUsers]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  useSmartPolling(
    () => fetchData(true),
    {
      enabled: Boolean(user?.id),
      intervalMs: 15000,
      fetchOnMount: false,
      fetchOnFocus: true
    }
  );

  const handleRegister = (sessionId: number, vehicle: string) => {
    const targetSession = sessions.find(s => s.id === sessionId);
    const alreadyRegistered = targetSession?.registrations?.some((r: any) => r.userId === user.id);
    if (alreadyRegistered) {
      toast.error('Bạn đã đăng ký xe trong ca tập này rồi. Mỗi tài khoản chỉ được đăng ký tối đa 1 xe trên cùng 1 ca!');
      return;
    }

    setConfirmDialog({
      isOpen: true,
      title: 'Xác nhận đăng ký',
      message: `Bạn có chắc chắn muốn đăng ký ${vehicle} không?\nLưu ý: Mỗi tài khoản chỉ được đăng ký 1 xe trên cùng một ca tập.`,
      onConfirm: async () => {
        setConfirmDialog(prev => ({ ...prev, isOpen: false }));
        try {
          await axios.post(`${API_BASE_URL}/api/training-registrations/register`, {
            trainingSessionId: sessionId,
            userId: user.id,
            vehicle
          });
          toast.success(`Đăng ký xe ${vehicle} thành công!`);
          fetchData();
        } catch (err: any) {
          toast.error(err.response?.data?.error || 'Lỗi khi đăng ký xe');
        }
      }
    });
  };

  
  const handleEditRegistration = async () => {
    if (!editModal.newVehicle) {
      toast.error('Vui lòng chọn xe');
      return;
    }
    try {
      await axios.put(`${API_BASE_URL}/api/training-registrations/${editModal.reg.id}`, {
        userId: user.id,
        vehicle: editModal.newVehicle
      });
      toast.success('Cập nhật đăng ký thành công!');
      setEditModal({ isOpen: false, reg: null, newVehicle: '' });
      fetchData();
    } catch (err: any) {
      toast.error(err.response?.data?.error || 'Lỗi khi cập nhật đăng ký');
    }
  };

  const handleCancelRegistration = (registrationId: number) => {
    setConfirmDialog({
      isOpen: true,
      title: 'Hủy đăng ký',
      message: 'Bạn có chắc chắn muốn hủy đăng ký xe này không?',
      onConfirm: async () => {
        setConfirmDialog(prev => ({ ...prev, isOpen: false }));
        try {
          await axios.delete(`${API_BASE_URL}/api/training-registrations/${registrationId}`, {
            data: { userId: user.id }
          });
          toast.success('Hủy đăng ký thành công!');
          fetchData();
        } catch (err: any) {
          toast.error(err.response?.data?.error || 'Lỗi khi hủy đăng ký');
        }
      }
    });
  };

  const formatRegistrationTime = (dateInput: any) => {
    if (!dateInput) return '';
    const d = new Date(dateInput);
    if (isNaN(d.getTime())) return '';
    const pad = (n: number) => String(n).padStart(2, '0');
    const hours = pad(d.getHours());
    const minutes = pad(d.getMinutes());
    const seconds = pad(d.getSeconds());
    const day = d.getDate();
    const month = d.getMonth() + 1;
    const year = d.getFullYear();
    return `${hours}:${minutes}:${seconds} ${day}/${month}/${year}`;
  };

  const handlePrintTickets = (registrationsToPrint: any[]) => {
    if (!registrationsToPrint || registrationsToPrint.length === 0) {
      toast.error('Không có dữ liệu đăng ký nào để in');
      return;
    }
    setPrintingRegistrations(registrationsToPrint);
    setTimeout(() => {
      window.print();
    }, 150);
  };

  // Prepare data for Admin LIST view (memoized)
  const allRegistrations = useMemo(() => {
    return allSessions.flatMap(session => 
      (session.registrations || []).map((reg: any) => ({
        ...reg,
        session
      }))
    );
  }, [allSessions]);

  const userOptions: any[] = useMemo(() => {
    return users.length > 0 ? users : Object.values(
      allRegistrations.reduce((acc: any, r: any) => {
        if (r.user && !acc[r.user.id]) {
          acc[r.user.id] = r.user;
        }
        return acc;
      }, {})
    );
  }, [users, allRegistrations]);

  const filteredRegistrations = useMemo(() => {
    return allRegistrations.filter((reg: any) => {
      const userName = (reg.user?.name || '').toLowerCase();
      const userEmail = (reg.user?.email || '').toLowerCase();
      const userPhone = (reg.user?.phone || '').toLowerCase();
      const vehicle = (reg.vehicle || '').toLowerCase();
      const groundName = (reg.session?.trainingGround?.name || '').toLowerCase();
      const shiftName = (reg.session?.trainingShift?.name || '').toLowerCase();
      const searchLower = debouncedSearchTerm.toLowerCase().trim();

      // 1. Tìm kiếm từ khóa chung (tên, email, sđt, xe, ca, trung tâm)
      const matchesSearch = !searchLower || 
                            userName.includes(searchLower) || 
                            userEmail.includes(searchLower) ||
                            userPhone.includes(searchLower) ||
                            vehicle.includes(searchLower) ||
                            groundName.includes(searchLower) ||
                            shiftName.includes(searchLower);

      // 2. Bộ lọc tên người dùng / chọn người dùng
      const matchesUser = !filterUserId || 
                          reg.userId?.toString() === filterUserId || 
                          userName.includes(filterUserId.toLowerCase());

      // 3. Khoảng thời gian tập: từ ngày đến ngày
      let regDateStr = '';
      if (reg.session?.date) {
        try {
          const d = new Date(reg.session.date);
          const pad = (n: number) => String(n).padStart(2, '0');
          regDateStr = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
        } catch {
          regDateStr = (reg.session.date || '').substring(0, 10);
        }
      }
      const matchesFromDate = !filterFromDate || regDateStr >= filterFromDate;
      const matchesToDate = !filterToDate || regDateStr <= filterToDate;

      // 4. Lọc theo trung tâm
      const matchesGround = !filterGround || reg.session?.trainingGround?.id?.toString() === filterGround;

      return matchesSearch && matchesUser && matchesFromDate && matchesToDate && matchesGround;
    }).sort((a: any, b: any) => {
      // Sắp xếp theo tên giáo viên / người dùng (theo thứ tự bảng chữ cái tiếng Việt)
      const nameA = (a.user?.name || a.user?.username || '').trim();
      const nameB = (b.user?.name || b.user?.username || '').trim();

      // Lấy từ cuối cùng (tên chính) để so sánh chuẩn tiếng Việt, nếu trùng thì so sánh cả họ tên
      const partsA = nameA.split(' ');
      const partsB = nameB.split(' ');
      const firstNameA = partsA[partsA.length - 1] || '';
      const firstNameB = partsB[partsB.length - 1] || '';

      const firstCompare = firstNameA.localeCompare(firstNameB, 'vi', { sensitivity: 'base' });
      if (firstCompare !== 0) return firstCompare;

      const fullCompare = nameA.localeCompare(nameB, 'vi', { sensitivity: 'base' });
      if (fullCompare !== 0) return fullCompare;

      // Nếu cùng tên thì sắp theo ngày tập tăng dần
      const dateA = new Date(a.session?.date || 0).getTime();
      const dateB = new Date(b.session?.date || 0).getTime();
      if (dateA !== dateB) return dateA - dateB;

      return (a.id || 0) - (b.id || 0);
    });
  }, [allRegistrations, debouncedSearchTerm, filterUserId, filterFromDate, filterToDate, filterGround]);

  const exportToExcel = () => {
    const dataToExport = filteredRegistrations.map((reg: any) => ({
      'Ngày tập': formatDateDisplay(reg.session.date),
      'Ca tập': reg.session.trainingShift?.name || '',
      'Giờ tập': `${reg.session.startTime || '?'} - ${reg.session.endTime || '?'}`,
      'Trung tâm': reg.session.trainingGround?.name || '',
      'Xe đăng ký': reg.vehicle,
      'Họ và tên': reg.user?.name || '',
      'Email': reg.user?.email || '',
      'Số điện thoại': reg.user?.phone || '',
      'Thời gian đăng ký': formatRegistrationTime(reg.createdAt)
    }));

    const ws = XLSX.utils.json_to_sheet(dataToExport);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Danh_sach_dang_ky_xe");
    XLSX.writeFile(wb, "danh_sach_dang_ky_xe.xlsx");
  };

  const uniqueGrounds = Array.from(new Set(allSessions.map(s => s.trainingGround?.id))).filter(Boolean)
                             .map(id => allSessions.find(s => s.trainingGround?.id === id)?.trainingGround);

  return (
    <AdminLayout user={user}>
      <style>{`
        @media print {
          @page {
            size: A4 portrait;
            margin: 6mm 5mm;
          }
          html, body, #root, .admin-layout, .main-content {
            background: white !important;
            margin: 0 !important;
            padding: 0 !important;
            width: 100% !important;
            height: auto !important;
            overflow: visible !important;
          }
          .no-print,
          aside,
          nav,
          header,
          .mobile-header,
          .app-header,
          .admin-layout > aside,
          .admin-sidebar {
            display: none !important;
          }
          .training-print-area {
            display: flex !important;
            flex-wrap: wrap !important;
            width: 100% !important;
            margin: 0 !important;
            padding: 0 !important;
            box-sizing: border-box !important;
          }
          .training-ticket-card {
            width: 48.5% !important;
            margin-right: 2% !important;
            margin-bottom: 4mm !important;
            height: 89mm !important;
            max-height: 89mm !important;
            box-sizing: border-box !important;
            border: 1.5px solid #000 !important;
            padding: 12px 16px !important;
            font-family: 'Times New Roman', Times, serif !important;
            color: #000 !important;
            background: #fff !important;
            page-break-inside: avoid !important;
            break-inside: avoid !important;
            display: flex !important;
            flex-direction: column !important;
            justify-content: space-between !important;
          }
          .training-ticket-card:nth-child(2n) {
            margin-right: 0 !important;
          }
          .training-ticket-card:nth-child(6n) {
            page-break-after: always !important;
            break-after: page !important;
            margin-bottom: 0 !important;
          }
          .training-ticket-card:last-child {
            page-break-after: auto !important;
            break-after: auto !important;
          }
        }
        @media screen {
          .training-print-area {
            display: none !important;
          }
        }
      `}</style>
      <div className="no-print">
        <div className="flex justify-between items-center mb-4" style={{ flexWrap: 'wrap', gap: '10px' }}>
        <div>
          <h2 style={{ margin: 0 }}>Đăng ký tập xe</h2>
          <p className="text-muted" style={{ marginTop: '0.5rem', marginBottom: 0 }}>
            {viewMode === 'GRID' ? 'Chọn các ca tập và xe còn trống để đăng ký' : viewMode === 'LIST' ? 'Danh sách thông tin người đăng ký tập xe' : 'Phân bổ xe thủ công cho người dùng'}
          </p>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
          {lastUpdated && (
            <span className="text-muted" style={{ fontSize: '0.82rem' }}>
              Cập nhật: {lastUpdated}
            </span>
          )}
          <button
            className="btn btn-light btn-sm"
            onClick={() => fetchData(false, true)}
            disabled={isRefreshing}
            style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', border: '1px solid var(--border)' }}
          >
            <RefreshCw size={14} className={isRefreshing ? 'animate-spin' : ''} />
            Làm mới
          </button>
        </div>
      </div>
      
      {isAdmin && (
        <div className="tabs mb-4" style={{ borderBottom: '1px solid var(--border)' }}>
          <div 
            className={`tab ${viewMode === 'GRID' ? 'active' : ''}`}
            onClick={() => setViewMode('GRID')}
            style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}
          >
            <Grid size={16} /> Giao diện đăng ký
          </div>
          <div 
            className={`tab ${viewMode === 'LIST' ? 'active' : ''}`}
            onClick={() => setViewMode('LIST')}
            style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}
          >
            <List size={16} /> Danh sách đăng ký
          </div>
          <div 
            className={`tab ${viewMode === 'ALLOCATE' ? 'active' : ''}`}
            onClick={() => setViewMode('ALLOCATE')}
            style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}
          >
            <ClipboardList size={16} /> Phân bổ xe
          </div>
        </div>
      )}

            {viewMode === 'ALLOCATE' && isAdmin ? (
        <div className="max-w-2xl mx-auto mb-8">
          <div className="bg-white rounded-2xl shadow-sm border p-6 md:p-8">
            <div className="text-center mb-8">
              <div className="inline-flex items-center justify-center w-14 h-14 bg-blue-50 text-primary rounded-full mb-4">
                <ClipboardList size={28} />
              </div>
              <h3 className="text-2xl font-bold text-gray-800">Phân bổ xe thủ công</h3>
              <p className="text-gray-500 mt-2">Dành cho quản lý/admin: Cho phép gán xe trống cho người dùng bất kể thời gian đóng/mở đăng ký của đợt tập.</p>
            </div>
            
            <div className="space-y-6">
              <div className="form-group">
                <label className="block mb-2 font-semibold text-gray-700">1. Chọn Đợt tập xe</label>
                <Select 
                  options={allSessions.map(s => ({
                    value: s.id,
                    label: `${formatDateDisplay(s.date)} - ${s.trainingGround?.name} - ${s.trainingShift?.name}`
                  }))}
                  onChange={(val: any) => {
                    setAllocateSessionId(val?.value || null);
                    setAllocateVehicle('');
                  }}
                  placeholder="Tìm kiếm đợt tập..."
                  isClearable
                  noOptionsMessage={() => "Không tìm thấy đợt tập nào"}
                  styles={{ control: (base) => ({ ...base, padding: '4px', borderRadius: '8px' }) }}
                />
              </div>
              
              {allocateSessionId && (
                <div className="form-group animate-fadeIn">
                  <label className="block mb-2 font-semibold text-gray-700">2. Chọn Xe trống</label>
                  <Select 
                    options={(allSessions.find(s => s.id === allocateSessionId)?.vehicles.split(',').map((v: string) => v.trim()).filter((v: string) => v) || [])
                      .filter((v: string) => !(allSessions.find(s => s.id === allocateSessionId)?.registrations || []).some((r: any) => r.vehicle === v))
                      .map((v: string) => ({ value: v, label: v }))
                    }
                    onChange={(val: any) => setAllocateVehicle(val?.value || '')}
                    placeholder="Chọn xe..."
                    isClearable
                    noOptionsMessage={() => "Không còn xe nào trống trong đợt tập này"}
                    styles={{ control: (base) => ({ ...base, padding: '4px', borderRadius: '8px' }) }}
                  />
                </div>
              )}

              {allocateSessionId && allocateVehicle && (
                <div className="form-group animate-fadeIn">
                  <label className="block mb-2 font-semibold text-gray-700">3. Chọn Người dùng</label>
                  <Select 
                    options={users.map(u => ({
                      value: u.id,
                      label: `${u.name || 'Không tên'} (${u.email || u.phone || u.username}) - ${u.role}`
                    }))}
                    onChange={(val: any) => setAllocateUserId(val?.value || null)}
                    placeholder="Tìm kiếm theo tên, email, sđt..."
                    isClearable
                    styles={{ control: (base) => ({ ...base, padding: '4px', borderRadius: '8px' }) }}
                  />
                </div>
              )}
              
              {allocateSessionId && allocateVehicle && allocateUserId && (
                <div className="pt-6 mt-6 border-t animate-fadeIn">
                  <button 
                    className="btn btn-primary w-full py-3 text-lg font-semibold rounded-xl shadow-sm flex items-center justify-center gap-2 hover:-translate-y-0.5 transition-transform"
                    onClick={async () => {
                      try {
                        setLoading(true);
                        await axios.post(`${API_BASE_URL}/api/training-registrations/register`, {
                          trainingSessionId: allocateSessionId,
                          vehicle: allocateVehicle,
                          userId: allocateUserId,
                          isAdminAction: true
                        });
                        toast.success('Phân bổ xe thành công!');
                        setAllocateSessionId(null);
                        setAllocateVehicle('');
                        setAllocateUserId(null);
                        fetchData();
                      } catch (err: any) {
                        toast.error(err.response?.data?.error || 'Lỗi khi phân bổ xe');
                      } finally {
                        setLoading(false);
                      }
                    }}
                    disabled={loading}
                  >
                    {loading ? 'Đang xử lý...' : 'Xác nhận phân bổ'}
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      ) : viewMode === 'LIST' && isAdmin ? (
        <div className="card mb-6" style={{ padding: '0' }}>
          <div style={{ padding: '1.5rem 1.5rem 0' }}>
            <div className="flex justify-between items-center mb-4" style={{ flexWrap: 'wrap', gap: '10px' }}>
              <h3 style={{ margin: 0 }}>Danh sách đăng ký ({filteredRegistrations.length})</h3>
              <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                <button 
                  onClick={() => handlePrintTickets(filteredRegistrations)} 
                  className="btn btn-primary" 
                  style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}
                  title="In tất cả phiếu đăng ký đang lọc (4 phiếu / trang A4)"
                >
                  <Printer size={16} /> In phiếu đăng ký ({filteredRegistrations.length})
                </button>
                <button onClick={exportToExcel} className="btn btn-success" style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                  <Download size={16} /> Xuất Excel
                </button>
              </div>
            </div>

            <div style={{ paddingBottom: '1.5rem', borderBottom: '1px solid var(--border)', display: 'flex', gap: '0.75rem', flexWrap: 'wrap', alignItems: 'center' }}>
              <div style={{ flex: '1 1 200px', minWidth: '180px', position: 'relative' }}>
                <Search size={16} style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)', color: '#94a3b8' }} />
                <input
                  type="text"
                  placeholder="Tìm tên, xe, email, sđt..."
                  className="form-control"
                  style={{ paddingLeft: '32px' }}
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                />
              </div>

              <div style={{ flex: '1 1 240px', minWidth: '220px' }}>
                <Select
                  options={[
                    { value: '', label: 'Tất cả người dùng' },
                    ...userOptions.map((u: any) => ({
                      value: String(u.id),
                      label: `${u.name || u.username} ${u.phone ? `(${u.phone})` : ''}`.trim()
                    }))
                  ]}
                  value={
                    filterUserId
                      ? {
                          value: String(filterUserId),
                          label: (() => {
                            const u = userOptions.find((o: any) => String(o.id) === String(filterUserId));
                            return u ? `${u.name || u.username} ${u.phone ? `(${u.phone})` : ''}`.trim() : 'Người dùng đã chọn';
                          })()
                        }
                      : { value: '', label: 'Tất cả người dùng' }
                  }
                  onChange={(val: any) => setFilterUserId(val?.value || '')}
                  placeholder="Tìm người dùng..."
                  isClearable
                  filterOption={(candidate, input) => {
                    if (!input) return true;
                    return removeAccents(candidate.label).includes(removeAccents(input));
                  }}
                  styles={{
                    control: (base) => ({
                      ...base,
                      minHeight: '38px',
                      borderRadius: '6px',
                      borderColor: '#cbd5e1',
                      fontSize: '0.9rem'
                    }),
                    menu: (base) => ({
                      ...base,
                      zIndex: 9999
                    })
                  }}
                />
              </div>

              <div style={{ width: '180px', position: 'relative' }}>
                <Filter size={16} style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)', color: '#94a3b8' }} />
                <select
                  className="form-control"
                  style={{ paddingLeft: '32px' }}
                  value={filterGround}
                  onChange={(e) => setFilterGround(e.target.value)}
                >
                  <option value="">Tất cả trung tâm</option>
                  {uniqueGrounds.map((ground: any) => (
                    <option key={ground.id} value={ground.id}>{ground.name}</option>
                  ))}
                </select>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                <span style={{ fontSize: '0.85rem', color: '#64748b', whiteSpace: 'nowrap' }}>Từ ngày:</span>
                <input
                  type="date"
                  className="form-control"
                  style={{ width: '145px' }}
                  value={filterFromDate}
                  onChange={(e) => setFilterFromDate(e.target.value)}
                  title="Khoảng thời gian tập: Từ ngày"
                />
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                <span style={{ fontSize: '0.85rem', color: '#64748b', whiteSpace: 'nowrap' }}>Đến ngày:</span>
                <input
                  type="date"
                  className="form-control"
                  style={{ width: '145px' }}
                  value={filterToDate}
                  onChange={(e) => setFilterToDate(e.target.value)}
                  title="Khoảng thời gian tập: Đến ngày"
                />
              </div>

              {(searchTerm || filterUserId || filterGround || filterFromDate || filterToDate) && (
                <button
                  className="btn btn-secondary"
                  style={{ display: 'flex', alignItems: 'center', gap: '0.25rem', padding: '0.45rem 0.75rem', fontSize: '0.85rem' }}
                  onClick={() => {
                    setSearchTerm('');
                    setFilterUserId('');
                    setFilterGround('');
                    setFilterFromDate('');
                    setFilterToDate('');
                  }}
                  title="Xóa bộ lọc"
                >
                  <RotateCcw size={14} /> Đặt lại
                </button>
              )}
            </div>
          </div>

          <div className="table-responsive">
            <table className="table table-hover">
              <thead>
                <tr>
                  <th>Ngày tập</th>
                  <th>Ca tập</th>
                  <th>Giờ tập</th>
                  <th>Trung tâm</th>
                  <th>Xe đăng ký</th>
                  <th>Họ và tên</th>
                  <th>Email / SĐT</th>
                  <th>Thời gian ĐK</th>
                  <th style={{ textAlign: 'center' }}>Hành động</th>
                </tr>
              </thead>
              <tbody>
                {filteredRegistrations.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="text-center py-8 text-gray-500">
                      Không tìm thấy dữ liệu đăng ký nào phù hợp
                    </td>
                  </tr>
                ) : (
                  filteredRegistrations
                    .slice((currentPage - 1) * itemsPerPage, currentPage * itemsPerPage)
                    .map((reg: any) => (
                    <tr key={reg.id}>
                      <td className="font-medium">{formatDateDisplay(reg.session.date)}</td>
                      <td>{reg.session.trainingShift?.name}</td>
                      <td className="text-sm text-gray-600">{reg.session.startTime || '?'} - {reg.session.endTime || '?'}</td>
                      <td>{reg.session.trainingGround?.name}</td>
                      <td>
                        <span style={{ fontWeight: 'bold', color: 'var(--primary)' }}>{reg.vehicle}</span>
                      </td>
                      <td className="font-medium">{reg.user?.name}</td>
                      <td>
                        <div className="text-sm">{reg.user?.email}</div>
                        <div className="text-xs text-gray-500">{reg.user?.phone}</div>
                      </td>
                      <td className="text-xs text-gray-500">{formatRegistrationTime(reg.createdAt)}</td>
                      <td>
                        <div style={{ display: 'flex', gap: '0.5rem', justifyContent: 'center' }}>
                          <button 
                            className="action-btn text-primary" 
                            title="In phiếu này" 
                            onClick={() => handlePrintTickets([reg])}
                            style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}
                          >
                            <Printer size={16} />
                          </button>
                          {isSuperAdmin && (
                            <>
                              <button className="action-btn" title="Sửa" onClick={() => setEditModal({ isOpen: true, reg, newVehicle: reg.vehicle })}><Edit size={16} /></button>
                              <button className="action-btn text-danger" title="Xóa" onClick={() => handleCancelRegistration(reg.id)}><Trash2 size={16} /></button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
          {filteredRegistrations.length > 0 && (
            <div className="pagination-wrapper p-4 border-t">
              <Pagination 
                currentPage={currentPage}
                totalPages={Math.ceil(filteredRegistrations.length / itemsPerPage)}
                onPageChange={setCurrentPage}
                totalItems={filteredRegistrations.length}
                itemsPerPage={itemsPerPage}
              />
            </div>
          )}
        </div>
      ) : (
      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        {/* Left side: Available sessions */}
        <div className="md:col-span-2">
          <div className="card">
            <h3 className="mb-4">Danh sách Đợt tập xe</h3>
            {loading ? (
              <p>Đang tải...</p>
            ) : sessions.length === 0 ? (
              <div className="text-center p-8 text-muted">
                Không có đợt tập xe nào đang mở đăng ký.
              </div>
            ) : (
              <>
                <div className="space-y-4">
                  {sessions.slice((currentPage - 1) * itemsPerPage, currentPage * itemsPerPage).map((session: any) => {
                    const now = new Date();
                    const openTime = session.registrationStartTime ? new Date(session.registrationStartTime) : null;
                    const closeTime = session.registrationEndTime ? new Date(session.registrationEndTime) : null;

                    const vehicles = (session.vehicles || '').split(',').map((v: string) => v.trim()).filter((v: string) => v);
                    const registrations = session.registrations || [];

                    if (vehicles.length === 0) return null;

                    const isFull = vehicles.length > 0 && vehicles.every((v: string) => registrations.some((r: any) => r.vehicle === v));
                    const isTimeExpired = closeTime ? now > closeTime : false;
                    const isUpcoming = openTime ? now < openTime : false;

                    let status = 'OPEN';
                    let statusText: React.ReactNode = 'Đang mở đăng ký';
                    let reasonMessage = '';

                    if (isUpcoming) {
                      status = 'UPCOMING';
                      statusText = <CountdownTimer targetDate={openTime!} />;
                    } else if (isTimeExpired) {
                      status = 'CLOSED';
                      statusText = 'Đóng đăng ký';
                      reasonMessage = 'Đóng do hết thời gian đăng ký, nếu người dùng chưa đăng ký vui lòng liên hệ bộ phận quản lý để được phân bổ xe.';
                    } else if (isFull) {
                      status = 'CLOSED';
                      statusText = 'Đóng đăng ký';
                      reasonMessage = 'Đóng đăng ký do hết suất đăng ký.';
                    }
                    
                    return (
                      <div key={session.id} className="bg-white rounded-xl shadow-sm border overflow-hidden transition-all hover:shadow-md">
                        <div style={{ backgroundColor: 'rgba(249, 250, 251, 0.8)', padding: '1rem', borderBottom: '1px solid #e5e7eb', display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: '1rem' }}>
                          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '1.5rem', color: '#1f2937', fontWeight: 500 }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', backgroundColor: '#fef3c7', color: '#92400e', padding: '4px 12px', borderRadius: '6px', fontSize: '0.9rem', border: '1px solid #fde68a' }}>
                              <Calendar size={18} className="text-amber-700" />
                              <span>Ngày đăng ký tập: <strong style={{ color: '#b45309' }}>{formatDateWithDayOfWeek(session.date)}</strong></span>
                            </div>
                            
                            {session.examDate && (
                              <div style={{ display: 'flex', alignItems: 'center', gap: '0.375rem', backgroundColor: '#e0f2fe', color: '#0369a1', padding: '3px 10px', borderRadius: '6px', fontSize: '0.85rem' }}>
                                <Calendar size={15} />
                                <span>Ngày SH: <strong>{formatDateWithDayOfWeek(session.examDate)}</strong></span>
                              </div>
                            )}

                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                              <MapPin size={18} className="text-primary" />
                              <span>{session.trainingGround?.name || 'Chưa xác định'}</span>
                            </div>
                            
                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                              <Clock size={18} className="text-primary" />
                              <span>
                                {session.trainingShift?.name} 
                                {(session.startTime || session.endTime) && (
                                  <span className="text-gray-500 font-normal ml-1">
                                    ({session.startTime || '?'} - {session.endTime || '?'})
                                  </span>
                                )}
                              </span>
                            </div>
                            
                            {(openTime || closeTime) && (
                              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.875rem', color: '#6b7280', paddingLeft: '1.5rem', borderLeft: '1px solid #e5e7eb' }}>
                                <span style={{fontWeight: 'normal'}}>
                                  Đăng ký: {openTime ? formatDateTimeDisplay(openTime) : '...'} - {closeTime ? formatDateTimeDisplay(closeTime) : '...'}
                                </span>
                              </div>
                            )}
                          </div>

                          <div style={{ display: 'flex', alignItems: 'center', gap: '1rem' }}>
                            {session.trainingGround?.mapUrl && (
                              <a 
                                href={session.trainingGround.mapUrl} 
                                target="_blank" 
                                rel="noreferrer"
                                className="btn-outline-primary"
                                style={{ display: 'flex', alignItems: 'center', gap: '0.375rem', padding: '0.375rem 0.75rem', border: '1px solid var(--primary)', color: 'var(--primary)', borderRadius: '0.5rem', fontSize: '0.875rem', fontWeight: 500, textDecoration: 'none' }}
                              >
                                <Map size={16} /> Xem bản đồ
                              </a>
                            )}
                            <span className="vehicle-card-badge m-0" style={{ 
                              backgroundColor: status === 'OPEN' ? '#e6f4ea' : status === 'UPCOMING' ? '#fef7e0' : '#fee2e2', 
                              color: status === 'OPEN' ? '#137333' : status === 'UPCOMING' ? '#b06000' : '#dc2626', 
                              padding: '6px 12px', 
                              fontSize: '13px', 
                              fontWeight: 600,
                              borderRadius: '6px' 
                            }}>
                              {statusText}
                            </span>
                          </div>
                        </div>

                        {reasonMessage && (
                          <div style={{
                            backgroundColor: isTimeExpired ? '#fffbeb' : '#fef2f2',
                            borderBottom: '1px solid ' + (isTimeExpired ? '#fde68a' : '#fecaca'),
                            color: isTimeExpired ? '#92400e' : '#b91c1c',
                            padding: '0.625rem 1rem',
                            display: 'flex',
                            alignItems: 'center',
                            gap: '0.5rem',
                            fontSize: '0.875rem',
                            fontWeight: 500
                          }}>
                            <Info size={16} className="shrink-0" />
                            <span>{reasonMessage}</span>
                          </div>
                        )}

                        <div className="p-5">
                          <div className="vehicle-grid">
                            {vehicles.map((vehicle: string) => {
                              const reg = registrations.find((r: any) => r.vehicle === vehicle);
                              const isMine = reg?.userId === user.id;
                              const isTaken = !!reg;
                              const disabled = status !== 'OPEN' || (isTaken && !isMine);

                              let cardClass = 'vehicle-card';
                              if (isMine) cardClass += ' mine';
                              else if (isTaken) cardClass += ' taken';
                              else if (disabled) cardClass += ' disabled';

                              return (
                                <div 
                                  key={vehicle} 
                                  className={cardClass}
                                  onClick={() => !disabled && handleRegister(session.id, vehicle)}
                                >
                                  <Car size={24} className="vehicle-card-icon" style={{ 
                                    color: isMine ? 'white' : isTaken ? '#adb5bd' : 'var(--primary)' 
                                  }} />
                                  <div className="vehicle-card-title">{vehicle}</div>
                                  {isMine ? (
                                    <div className="vehicle-card-badge badge-mine">Của bạn</div>
                                  ) : isTaken ? (
                                    <div className="vehicle-card-badge badge-taken">{reg.user?.name || 'Đã có người ĐK'}</div>
                                  ) : disabled ? (
                                    <div className="vehicle-card-badge badge-taken">Không khả dụng</div>
                                  ) : (
                                    <div className="vehicle-card-badge badge-free">Trống</div>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              {sessions.length > 0 && (
                <div className="pagination-wrapper mt-6 border-t pt-4 px-2">
                  <Pagination 
                    currentPage={currentPage}
                      totalPages={Math.ceil(sessions.length / itemsPerPage)}
                      onPageChange={setCurrentPage}
                      totalItems={sessions.length}
                      itemsPerPage={itemsPerPage}
                    />
                  </div>
                )}
              </>
            )}
          </div>
        </div>

        {/* Right side: My registrations */}
        <div className="md:col-span-1">
          <div className="card sticky top-4">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <h3 className="flex items-center gap-2 m-0 text-base font-semibold">
                <CheckCircle size={20} className="text-success" />
                Xe đã đăng ký
              </h3>
              {(() => {
                const today = new Date();
                today.setHours(0, 0, 0, 0);
                const currentTabRegs = myRegistrations.filter((r: any) => {
                  const examDate = r.trainingSession?.examDate ? new Date(r.trainingSession.examDate) : null;
                  if (examDate) examDate.setHours(0, 0, 0, 0);
                  if (regTab === 'UPCOMING') {
                    return !examDate || examDate.getTime() >= today.getTime();
                  } else {
                    return examDate && examDate.getTime() < today.getTime();
                  }
                });

                if (currentTabRegs.length === 0) return null;

                return (
                  <button
                    onClick={() => {
                      const toPrint = currentTabRegs.slice(0, 2).map((r: any) => ({
                        ...r,
                        user,
                        session: r.trainingSession
                      }));
                      handlePrintTickets(toPrint);
                    }}
                    className="btn btn-outline-primary"
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '0.375rem',
                      padding: '0.35rem 0.65rem',
                      fontSize: '0.8rem',
                      borderRadius: '6px'
                    }}
                    title="In tối đa 2 phiếu đăng ký trên 1 lần in"
                  >
                    <Printer size={15} /> In phiếu đăng ký
                  </button>
                );
              })()}
            </div>

            {/* Tabs for Xe đã đăng ký */}
            <div style={{ display: 'flex', gap: '0.5rem', marginBottom: '1rem', borderBottom: '1px solid var(--border)', paddingBottom: '0.5rem' }}>
              <button
                onClick={() => setRegTab('UPCOMING')}
                style={{
                  flex: 1,
                  padding: '6px 10px',
                  borderRadius: '6px',
                  fontSize: '0.825rem',
                  fontWeight: 600,
                  border: 'none',
                  cursor: 'pointer',
                  backgroundColor: regTab === 'UPCOMING' ? 'var(--primary)' : '#f1f5f9',
                  color: regTab === 'UPCOMING' ? '#ffffff' : '#64748b',
                  transition: 'all 0.2s'
                }}
              >
                Đợt sắp thi sát hạch
              </button>
              <button
                onClick={() => setRegTab('PAST')}
                style={{
                  flex: 1,
                  padding: '6px 10px',
                  borderRadius: '6px',
                  fontSize: '0.825rem',
                  fontWeight: 600,
                  border: 'none',
                  cursor: 'pointer',
                  backgroundColor: regTab === 'PAST' ? 'var(--primary)' : '#f1f5f9',
                  color: regTab === 'PAST' ? '#ffffff' : '#64748b',
                  transition: 'all 0.2s'
                }}
              >
                Đợt đã sát hạch
              </button>
            </div>

            {(() => {
              const today = new Date();
              today.setHours(0, 0, 0, 0);
              const filteredList = myRegistrations.filter((r: any) => {
                const examDate = r.trainingSession?.examDate ? new Date(r.trainingSession.examDate) : null;
                if (examDate) examDate.setHours(0, 0, 0, 0);
                if (regTab === 'UPCOMING') {
                  return !examDate || examDate.getTime() >= today.getTime();
                } else {
                  return examDate && examDate.getTime() < today.getTime();
                }
              });

              if (filteredList.length === 0) {
                return (
                  <p className="text-sm text-muted">
                    {regTab === 'UPCOMING'
                      ? 'Không có xe nào thuộc đợt sắp thi sát hạch.'
                      : 'Không có xe nào thuộc đợt đã qua sát hạch.'}
                  </p>
                );
              }

              return (
                <div className="registered-vehicle-list" style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                  {filteredList.map(reg => {
                    const now = new Date();
                    const closeTime = reg.trainingSession?.registrationEndTime ? new Date(reg.trainingSession.registrationEndTime) : null;
                    
                    let isClosed = false;
                    if (closeTime) {
                      isClosed = now > closeTime;
                    } else if (reg.trainingSession?.date) {
                      const sessionDate = new Date(reg.trainingSession.date);
                      sessionDate.setHours(0, 0, 0, 0);
                      if (sessionDate.getTime() < today.getTime()) {
                        isClosed = true;
                      }
                    }

                    const regTime = reg.createdAt ? new Date(reg.createdAt) : null;
                    const diffMinutes = regTime ? (now.getTime() - regTime.getTime()) / (1000 * 60) : 999;
                    const isOver10Min = diffMinutes > 10;
                    const canCancel = isSuperAdmin || (!isClosed && !isOver10Min);

                    return (
                      <div key={reg.id} className="registered-vehicle-card" style={{ display: 'flex', flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: '1rem', border: '1px solid var(--border)', borderRadius: '8px', backgroundColor: '#f8f9fa' }}>
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '1rem', alignItems: 'center', flex: 1 }}>
                          <span style={{ fontWeight: 'bold', fontSize: '1.1rem', color: 'var(--primary)', minWidth: '60px' }}>{reg.vehicle}</span>
                          
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '1rem', fontSize: '0.9rem', color: 'var(--text-muted)' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.375rem' }}>
                              <Calendar size={14} /> {formatDateWithDayOfWeek(reg.trainingSession?.date)}
                            </div>
                            {reg.trainingSession?.examDate && (
                              <div style={{ display: 'flex', alignItems: 'center', gap: '0.375rem', color: '#0369a1' }}>
                                <Calendar size={14} /> Ngày SH: <strong>{formatDateWithDayOfWeek(reg.trainingSession.examDate)}</strong>
                              </div>
                            )}
                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.375rem' }}>
                              <MapPin size={14} /> {reg.trainingSession?.trainingGround?.name}
                            </div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.375rem' }}>
                              <Clock size={14} /> {reg.trainingSession?.trainingShift?.name}
                              {(reg.trainingSession?.startTime || reg.trainingSession?.endTime) && (
                                <span style={{ marginLeft: '4px' }}>
                                  ({reg.trainingSession?.startTime || '?'} - {reg.trainingSession?.endTime || '?'})
                                </span>
                              )}
                            </div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.375rem', color: '#374151' }}>
                              <Clock size={14} className="text-primary" />
                              <span>ĐK lúc: <strong>{formatDateTimeDisplay(reg.createdAt)}</strong></span>
                            </div>
                          </div>
                        </div>
                        
                        <div style={{ marginLeft: '0.5rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                          <button 
                            onClick={() => handlePrintTickets([{ ...reg, user, session: reg.trainingSession }])}
                            className="action-btn text-primary"
                            style={{ backgroundColor: '#e0f2fe', border: '1px solid #bae6fd', display: 'flex', padding: '0.5rem', borderRadius: '8px' }}
                            title="In phiếu đăng ký"
                          >
                            <Printer size={16} />
                          </button>
                          {canCancel ? (
                            <button 
                              onClick={() => handleCancelRegistration(reg.id)}
                              className="action-btn"
                              style={{ color: 'var(--danger)', backgroundColor: '#fee2e2', border: '1px solid #fecaca', display: 'flex', padding: '0.5rem', borderRadius: '8px' }}
                              title={isSuperAdmin ? "Hủy đăng ký (Quyền SuperAdmin)" : "Hủy đăng ký (Chỉ được hủy trong vòng 10 phút kể từ lúc đăng ký)"}
                            >
                              <XCircle size={16} />
                            </button>
                          ) : (
                            isOver10Min && !isClosed && (
                              <span style={{ fontSize: '0.75rem', color: '#9ca3af', fontStyle: 'italic' }}>Quá 10p</span>
                            )
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              );
            })()}
          </div>
        </div>
      </div>
      )}

      <ConfirmModal
        isOpen={confirmDialog.isOpen}
        title={confirmDialog.title}
        message={confirmDialog.message}
        onConfirm={confirmDialog.onConfirm}
        onCancel={() => setConfirmDialog(prev => ({ ...prev, isOpen: false }))}
      />
    
      {editModal.isOpen && (
        <div className="modal-backdrop">
          <div className="modal-content" style={{ maxWidth: '400px' }}>
            <h3 className="mb-4">Sửa đăng ký xe</h3>
            <div className="form-group mb-4">
              <label>Học viên: <strong>{editModal.reg.user?.name}</strong></label>
            </div>
            <div className="form-group mb-4">
              <label>Đợt tập: <strong>{formatDateDisplay(editModal.reg.session?.date)} ({editModal.reg.session?.trainingShift?.name})</strong></label>
            </div>
            <div className="form-group mb-4">
              <label>Chọn xe mới</label>
              <select 
                className="form-control" 
                value={editModal.newVehicle} 
                onChange={e => setEditModal({...editModal, newVehicle: e.target.value})}
              >
                <option value="">-- Chọn xe --</option>
                {editModal.reg.session?.vehicles.split(',').map((v: string) => v.trim()).filter((v: string) => v).map((v: string) => {
                  const isTaken = editModal.reg.session.registrations?.some((r: any) => r.vehicle === v && r.id !== editModal.reg.id);
                  return (
                    <option key={v} value={v} disabled={isTaken}>
                      {v} {isTaken ? '(Đã có người đăng ký)' : ''}
                    </option>
                  );
                })}
              </select>
            </div>
            <div className="flex justify-end gap-2 mt-4">
              <button className="btn btn-secondary" onClick={() => setEditModal({ isOpen: false, reg: null, newVehicle: '' })}>Hủy</button>
              <button className="btn btn-primary" onClick={handleEditRegistration}>Lưu thay đổi</button>
            </div>
          </div>
        </div>
      )}
      </div>

      {/* Print Only Area for Training Registration Tickets (6 tickets per A4 - 2x3) */}
      <div className="training-print-area">
        {printingRegistrations.map((reg: any) => (
          <div className="training-ticket-card" key={reg.id}>
            {/* Header */}
            <div>
              <div style={{ textAlign: 'center', marginBottom: '4px' }}>
                <div style={{ fontSize: '12px', fontWeight: 'bold', textTransform: 'uppercase', letterSpacing: '0.3px', lineHeight: '1.2' }}>
                  PHÒNG QUẢN LÝ ĐÀO TẠO
                </div>
                <div style={{ display: 'inline-block', fontSize: '12px', fontWeight: 'bold', textTransform: 'uppercase', borderBottom: '1px solid #000', paddingBottom: '1px', marginTop: '2px', lineHeight: '1.2' }}>
                  TRUNG TÂM ĐÀO TẠO LÁI XE
                </div>
              </div>

              {/* Title */}
              <div style={{ textAlign: 'center', fontWeight: 'bold', fontSize: '15px', textTransform: 'uppercase', margin: '10px 0 12px', letterSpacing: '0.5px' }}>
                PHIẾU ĐĂNG KÝ TẬP XE
              </div>

              {/* Info Table / Details */}
              <div style={{ fontSize: '13px', lineHeight: '1.7' }}>
                <div style={{ display: 'flex', marginBottom: '4px' }}>
                  <span style={{ width: '90px', minWidth: '90px' }}>Họ tên:</span>
                  <span style={{ fontWeight: 'bold', textTransform: 'uppercase', fontSize: '13.5px' }}>
                    {reg.user?.name || reg.user?.username || ''}
                  </span>
                </div>
                <div style={{ display: 'flex', marginBottom: '4px' }}>
                  <span style={{ width: '90px', minWidth: '90px' }}>Sân tập:</span>
                  <span>{reg.session?.trainingGround?.name || ''}</span>
                </div>
                <div style={{ display: 'flex', marginBottom: '4px' }}>
                  <span style={{ width: '90px', minWidth: '90px' }}>Ngày tập:</span>
                  <span style={{ fontWeight: '500' }}>{formatDateDisplay(reg.session?.date)}</span>
                </div>
                <div style={{ display: 'flex', marginBottom: '4px' }}>
                  <span style={{ width: '90px', minWidth: '90px' }}>Ca tập:</span>
                  <span>
                    {reg.session?.trainingShift?.name || ''}
                    {(reg.session?.startTime || reg.session?.endTime) ? ` (${reg.session?.startTime || '?'} - ${reg.session?.endTime || '?'})` : ''}
                  </span>
                </div>
                <div style={{ display: 'flex', marginBottom: '4px' }}>
                  <span style={{ width: '90px', minWidth: '90px' }}>Xe đăng ký:</span>
                  <span style={{ fontWeight: 'bold', fontSize: '14px' }}>{reg.vehicle}</span>
                </div>
              </div>
            </div>

            {/* Footer timestamp */}
            <div style={{ borderTop: '1px dashed #666', paddingTop: '6px', marginTop: '6px', fontSize: '11px', color: '#111' }}>
              <span>Thời gian xác nhận đăng ký: </span>
              <strong>{formatRegistrationTime(reg.createdAt)}</strong>
            </div>
          </div>
        ))}
      </div>

    </AdminLayout>
  );
};

export default TrainingRegistration;
