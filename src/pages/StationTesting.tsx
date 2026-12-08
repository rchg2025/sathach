import { useEffect, useState, useMemo, useCallback } from 'react';
import axios from 'axios';
import { Play, Car, CheckCircle, UserX, Scan, RefreshCw } from 'lucide-react';
import { Html5Qrcode } from 'html5-qrcode';
import toast from 'react-hot-toast';
import Select from 'react-select';
import AdminLayout from '../components/AdminLayout';
import { toTitleCase, removeAccents } from '../utils/stringUtils';
import { getLocalDateString, formatTimeDisplay } from '../utils/dateUtils';
import { Pagination } from '../components/Pagination';
import { API_BASE_URL } from '../config';
import { useDebounce } from '../hooks/useDebounce';
import { useSmartPolling } from '../hooks/useSmartPolling';

import ConfirmModal from '../components/ConfirmModal';

const StationTesting = () => {
  const [students, setStudents] = useState<any[]>([]);
  const [vehicles, setVehicles] = useState<any[]>([]);
  const [testTypes, setTestTypes] = useState<any[]>([]);
  const [assignments, setAssignments] = useState<any[]>([]);
  const [user, setUser] = useState<any>(null);
  
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [selectedStudent, setSelectedStudent] = useState<any>(null);
  const [selectedAssignment, setSelectedAssignment] = useState<any>(null);
  const [selectedTestType, setSelectedTestType] = useState<any>(null);
  const [selectedVehicleId, setSelectedVehicleId] = useState<number | null>(null);
  const [availableAssignments, setAvailableAssignments] = useState<any[]>([]);
  const [isScannerOpen, setIsScannerOpen] = useState(false);
  
  const [confirmAction, setConfirmAction] = useState<{ isOpen: boolean, title: string, message: string, onConfirm: () => void } | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const debouncedSearchQuery = useDebounce(searchQuery, 200);
  const [filterStatus, setFilterStatus] = useState('ALL');
  const [filterDate, setFilterDate] = useState(() => getLocalDateString());
  const [currentPage, setCurrentPage] = useState(1);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [lastUpdated, setLastUpdated] = useState('');
  const itemsPerPage = 10;

  const displayedTestTypes = useMemo(
    () => testTypes.filter(tt => assignments.some((a: any) => a.testTypeId === tt.id)),
    [testTypes, assignments]
  );

  useEffect(() => {
    const u = localStorage.getItem('user');
    if (u) {
      setUser(JSON.parse(u));
    }
    Promise.all([
      axios.get(`${API_BASE_URL}/api/manager/vehicle-types`),
      axios.get(`${API_BASE_URL}/api/manager/test-types`)
    ])
      .then(([vehiclesRes, testTypesRes]) => {
        setVehicles(vehiclesRes.data.filter((v: any) => v.isActive));
        setTestTypes(testTypesRes.data);
      })
      .catch(e => {
        console.error(e);
        toast.error('Lỗi lấy danh mục xe và trạm thi');
      });
  }, []);

  const fetchStudentsData = useCallback(async (currentUser: any, date: string, showError = false, manual = false) => {
    if (!currentUser?.id) return;
    if (manual) setIsRefreshing(true);
    try {
      const queryDate = date ? date : 'ALL';
      const studentsRes = await axios.get(
        `${API_BASE_URL}/api/manager/station/students-v2?userId=${currentUser.id}&role=${currentUser.role}&date=${queryDate}`
      );
      setStudents(studentsRes.data.students || []);
      setAssignments(studentsRes.data.assignments || []);
      setLastUpdated(new Date().toLocaleTimeString('vi-VN', { hour12: false }));
    } catch (e) {
      console.error(e);
      if (showError) toast.error('Lỗi lấy dữ liệu');
    } finally {
      if (manual) setIsRefreshing(false);
    }
  }, []);

  useEffect(() => {
    if (user?.id) {
      fetchStudentsData(user, filterDate, true);
    }
  }, [user, filterDate, fetchStudentsData]);

  useSmartPolling(
    () => {
      if (user?.id) return fetchStudentsData(user, filterDate, false);
    },
    {
      enabled: Boolean(user?.id),
      intervalMs: 12000,
      fetchOnMount: false,
      fetchOnFocus: true
    }
  );

  useEffect(() => {
    let html5QrCode: Html5Qrcode | null = null;
    let isMounted = true;

    if (isScannerOpen) {
      const initScanner = setTimeout(async () => {
        if (!isMounted) return;

        html5QrCode = new Html5Qrcode("qr-reader", { verbose: false } as any);

        const onScanSuccess = (decodedText: string) => {
          let value = decodedText.trim();
          if (value.includes('|')) {
            const parts = value.split('|');
            if (parts[0] && parts[0].length >= 12) {
              value = parts[0].substring(0, 12);
            }
          }
          setSearchQuery(value);
          setCurrentPage(1);
          setIsScannerOpen(false);
          toast.success('Đã quét thành công CCCD!');
        };

        try {
          await html5QrCode.start(
            { facingMode: "environment" } as any,
            { fps: 15, disableFlip: false },
            onScanSuccess,
            () => {} // Bỏ qua lỗi khung hình rỗng
          );
        } catch (err: any) {
          if (!isMounted) return;
          console.error("Scanner failed:", err);
          let errMsg = typeof err === 'string' ? err : (err?.name || err?.message || JSON.stringify(err) || '');
          const isZaloOrFB = /Zalo|FBAN|FBAV|Messenger/i.test(navigator.userAgent);
          if (isZaloOrFB) {
            alert('⚠️ BẠN ĐANG MỞ BẰNG ZALO / FACEBOOK?\n\nCác ứng dụng này thường CHẶN CAMERA. Bạn hãy nhấn vào nút 3 chấm góc phải trên cùng và chọn "Mở bằng trình duyệt" (Chrome / Safari) để quét nhé!');
          } else if (errMsg.includes('NotReadableError') || errMsg.includes('Could not start video source')) {
            alert('⚠️ CAMERA ĐANG BỊ KẸT!\n\nLỗi này xảy ra do camera đang bị ứng dụng khác sử dụng (hoặc chưa kịp tắt sau khi tải lại trang).\n\n👉 CÁCH SỬA: Đóng hoàn toàn trình duyệt này (vuốt tắt ứng dụng) rồi mở lại, hoặc kiểm tra xem có ứng dụng nào khác đang dùng camera không.');
          } else if (errMsg.includes('NotAllowedError') || errMsg.includes('permission') || errMsg.includes('Permission')) {
            alert('❌ Trình duyệt đã chặn quyền truy cập Camera.\n\n👉 Vui lòng bấm vào biểu tượng Ổ KHÓA 🔒 trên thanh địa chỉ.\n👉 Chọn "Quyền" -> "Cho phép" Camera.\n👉 Sau đó tải lại trang (F5) và thử lại.');
          } else {
            toast.error('Không thể bật camera. Lỗi: ' + errMsg);
          }
          setIsScannerOpen(false);
        }
      }, 200); // Delay 200ms to bypass React 18 StrictMode double mount

      return () => {
        isMounted = false;
        clearTimeout(initScanner);
        if (html5QrCode && html5QrCode.isScanning) {
          html5QrCode.stop().then(() => {
            html5QrCode?.clear();
          }).catch(console.error);
        }
      };
    }
  }, [isScannerOpen]);

  // Static metadata and student data are fetched separately by fetchStudentsData.

  const openStartTestModal = (student: any) => {
    const studentAssignments = assignments.filter(a => 
      a.courseId === student.courseId || 
      (a.course && a.course.name === student.courseName) ||
      student.RetakeSession?.some((rs: any) => rs.targetCourseId === a.courseId)
    );
    if (!studentAssignments || studentAssignments.length === 0) {
      toast.error('Không tìm thấy bài thi được phân công cho khóa này');
      return;
    }
    
    const unstartedAssignments = studentAssignments.filter(a => {
      const tr = student.testResults?.find((t: any) => t.testTypeId === a.testType?.id);
      const isFailedByScore = tr && ['FINISHED', 'TRANSFERRED'].includes(tr.status) && tr.totalScore < (a.testType?.passingScore ?? 80);
      return !tr || ['Chưa thi', 'PENDING', 'CONFIRMED', 'FAILED', 'ABSENT'].includes(tr.status) || isFailedByScore;
    });
    
    if (unstartedAssignments.length === 0) {
       toast.error('Học viên đã hoàn thành hoặc đang thi tất cả bài thi được phân công');
       return;
    }

    setSelectedStudent(student);
    setAvailableAssignments(unstartedAssignments);
    setSelectedAssignment(unstartedAssignments[0]);
    setSelectedTestType(unstartedAssignments[0].testType);
    setSelectedVehicleId(null);
    setIsModalOpen(true);
  };

  const handleStartTest = async () => {
    if (!selectedVehicleId) {
      toast.error('Vui lòng chọn Số xe');
      return;
    }
    try {
      await axios.post(`${API_BASE_URL}/api/manager/station/start-test`, {
        studentId: selectedStudent.id,
        testTypeId: selectedTestType?.id,
        vehicleId: selectedVehicleId,
        stationManagerId: user.id
      });
      toast.success('Bắt đầu thi thành công. Đã chuyển thông tin tới Giám khảo.');
      setIsModalOpen(false);
      
      // Update local state to reflect IN_PROGRESS
      setStudents(prev => prev.map(s => {
        if (s.id === selectedStudent.id) {
          const newTestResults = [...(s.testResults || [])];
          const trIndex = newTestResults.findIndex(tr => tr.testTypeId === selectedTestType?.id);
          const trData = {
            testTypeId: selectedTestType?.id,
            status: 'IN_PROGRESS',
            vehicleId: selectedVehicleId,
            stationManager: user,
            startTime: new Date().toISOString()
          };
          if (trIndex > -1) {
            newTestResults[trIndex] = { ...newTestResults[trIndex], ...trData };
          } else {
            newTestResults.push(trData);
          }
          return { ...s, testResults: newTestResults };
        }
        return s;
      }));
    } catch (e: any) {
      toast.error(e.response?.data?.error || 'Lỗi khi bắt đầu thi');
    }
  };

  const handleEndTest = async (student: any) => {
    const targetTr = student.testResults?.find((tr: any) => ['IN_PROGRESS', 'FINISHED', 'FAILED', 'PASSED'].includes(tr.status));
    if (!targetTr) return toast.error('Không tìm thấy bài thi đang diễn ra hoặc chưa kết thúc');

    try {
      await axios.post(`${API_BASE_URL}/api/manager/station/end-test`, {
        studentId: student.id,
        testTypeId: targetTr.testTypeId
      });
      toast.success('Kết thúc và chuyển điểm thành công.');
      
      setStudents(prev => prev.map(s => {
        if (s.id === student.id) {
          const newTestResults = [...(s.testResults || [])];
          const trIndex = newTestResults.findIndex(tr => tr.testTypeId === targetTr.testTypeId);
          if (trIndex > -1) {
            newTestResults[trIndex] = { ...newTestResults[trIndex], status: 'TRANSFERRED' };
          }
          return { ...s, testResults: newTestResults };
        }
        return s;
      }));
    } catch (e: any) {
      toast.error(e.response?.data?.error || 'Lỗi khi kết thúc thi');
    }
  };

  const handleConfirmTest = async (student: any) => {
    const studentAssignments = assignments.filter(a => 
      a.courseId === student.courseId || 
      (a.course && a.course.name === student.courseName) ||
      student.RetakeSession?.some((rs: any) => rs.targetCourseId === a.courseId)
    );
    
    const unconfirmedAssignments = studentAssignments.filter(a => {
      const tr = student.testResults?.find((t: any) => t.testTypeId === a.testType?.id);
      const isFailedByScore = tr && ['FINISHED', 'TRANSFERRED'].includes(tr.status) && tr.totalScore < (a.testType?.passingScore ?? 80);
      return !tr || ['Chưa thi', 'PENDING', 'FAILED', 'ABSENT'].includes(tr.status) || isFailedByScore;
    });

    if (unconfirmedAssignments.length === 0) return toast.error('Không tìm thấy bài thi cần xác nhận');

    try {
      for (const assignment of unconfirmedAssignments) {
        await axios.post(`${API_BASE_URL}/api/manager/station/confirm-test`, {
          studentId: student.id,
          testTypeId: assignment.testType?.id,
          stationManagerId: user?.id
        });
      }
      toast.success('Đã xác nhận cho thí sinh thi thành công.');
      
      setStudents(prev => prev.map(s => {
        if (s.id === student.id) {
          const newTestResults = [...(s.testResults || [])];
          for (const assignment of unconfirmedAssignments) {
            const trIndex = newTestResults.findIndex(tr => tr.testTypeId === assignment.testType?.id);
            if (trIndex > -1) {
              newTestResults[trIndex] = { ...newTestResults[trIndex], status: 'CONFIRMED' };
            } else {
              newTestResults.push({ testTypeId: assignment.testType?.id, status: 'CONFIRMED' });
            }
          }
          return { ...s, testResults: newTestResults };
        }
        return s;
      }));
    } catch (e: any) {
      toast.error(e.response?.data?.error || 'Lỗi khi xác nhận thi');
    }
  };

  const handleMarkAbsent = async (student: any) => {
    const studentAssignments = assignments.filter(a => 
      a.courseId === student.courseId || 
      (a.course && a.course.name === student.courseName) ||
      student.RetakeSession?.some((rs: any) => rs.targetCourseId === a.courseId)
    );
    
    const unstartedAssignments = studentAssignments.filter(a => {
      const tr = student.testResults?.find((t: any) => t.testTypeId === a.testType?.id);
      const isFailedByScore = tr && ['FINISHED', 'TRANSFERRED'].includes(tr.status) && tr.totalScore < (a.testType?.passingScore ?? 80);
      return !tr || ['Chưa thi', 'PENDING', 'CONFIRMED', 'FAILED', 'ABSENT'].includes(tr.status) || isFailedByScore;
    });

    if (unstartedAssignments.length === 0) return toast.error('Không tìm thấy bài thi chưa bắt đầu');

    try {
      for (const assignment of unstartedAssignments) {
        await axios.post(`${API_BASE_URL}/api/manager/station/mark-absent`, {
          studentId: student.id,
          testTypeId: assignment.testType?.id,
          stationManagerId: user?.id
        });
      }
      toast.success('Đã đánh dấu vắng thành công.');
      
      setStudents(prev => prev.map(s => {
        if (s.id === student.id) {
          const newTestResults = [...(s.testResults || [])];
          for (const assignment of unstartedAssignments) {
            const trIndex = newTestResults.findIndex(tr => tr.testTypeId === assignment.testType?.id);
            if (trIndex > -1) {
              newTestResults[trIndex] = { ...newTestResults[trIndex], status: 'ABSENT', totalScore: 0 };
            } else {
              newTestResults.push({ testTypeId: assignment.testType?.id, status: 'ABSENT', totalScore: 0 });
            }
          }
          return { ...s, testResults: newTestResults };
        }
        return s;
      }));
    } catch (e: any) {
      toast.error(e.response?.data?.error || 'Lỗi khi đánh dấu vắng');
    }
  };

  const getStudentStatusText = (student: any) => {
    if (!student.testResults || student.testResults.length === 0) return 'Chưa thi';
    const completedCount = student.testResults.filter((tr: any) => ['TRANSFERRED', 'ABSENT', 'FINISHED', 'FAILED', 'PASSED'].includes(tr.status)).length;
    if (displayedTestTypes.length > 0 && completedCount >= displayedTestTypes.length) return 'Hoàn thành bài thi';
    
    const inProgress = student.testResults.find((tr: any) => tr.status === 'IN_PROGRESS');
    if (inProgress) return 'Đang thi';
    const finished = student.testResults.find((tr: any) => ['FINISHED', 'FAILED', 'PASSED'].includes(tr.status));
    if (finished) return 'Đã kết thúc';
    
    const transferredCount = student.testResults.filter((tr: any) => tr.status === 'TRANSFERRED' || tr.status === 'ABSENT').length;
    if (transferredCount > 0) return 'Đã chuyển điểm';
    return 'Chưa thi';
  };

  const getStudentStatus = (student: any) => {
    if (!student.testResults || student.testResults.length === 0) return 'Chưa thi';
    
    const completedCount = student.testResults.filter((tr: any) => ['TRANSFERRED', 'ABSENT', 'FINISHED', 'FAILED', 'PASSED'].includes(tr.status)).length;
    if (displayedTestTypes.length > 0 && completedCount >= displayedTestTypes.length) {
      return (
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: '4px', lineHeight: '1.4', textAlign: 'left', whiteSpace: 'nowrap' }}>
          <span>Hoàn thành bài thi</span>
        </div>
      );
    }

    const inProgress = student.testResults.find((tr: any) => tr.status === 'IN_PROGRESS');
    if (inProgress) {
      const v = vehicles.find(v => v.id === inProgress.vehicleId);
      let line1 = `Đang thi (${v ? v.name : 'Xe ID ' + inProgress.vehicleId})`;
      if (inProgress.stationManager) {
        line1 += ` - Bắt đầu bởi ${inProgress.stationManager.name}`;
      }
      let line2 = inProgress.startTime ? `Lúc: ${formatTimeDisplay(inProgress.startTime)}` : '';
      return (
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: '4px', lineHeight: '1.4', textAlign: 'left', whiteSpace: 'nowrap' }}>
          <span>{line1}</span>
          {line2 && <span style={{ fontSize: '0.85em', opacity: 0.9, fontWeight: 'normal' }}>{line2}</span>}
        </div>
      );
    }
    
    const finished = student.testResults.find((tr: any) => ['FINISHED', 'FAILED', 'PASSED'].includes(tr.status));
    if (finished) {
      const v = vehicles.find(v => v.id === finished.vehicleId);
      let line1 = `Đã kết thúc ${v ? `(${v.name})` : ''}`;
      if (finished.stationManager) {
        line1 += ` - Trưởng trạm: ${finished.stationManager.name}`;
      }
      let line2 = '';
      if (finished.startTime) line2 += `Bắt đầu: ${formatTimeDisplay(finished.startTime)}`;
      if (finished.endTime) line2 += ` - Kết thúc: ${formatTimeDisplay(finished.endTime)}`;
      return (
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: '4px', lineHeight: '1.4', textAlign: 'left', whiteSpace: 'nowrap' }}>
          <span>{line1}</span>
          {line2 && <span style={{ fontSize: '0.85em', opacity: 0.9, fontWeight: 'normal' }}>{line2}</span>}
        </div>
      );
    }
    
    const transferredCount = student.testResults.filter((tr: any) => tr.status === 'TRANSFERRED' || tr.status === 'ABSENT').length;
    if (transferredCount > 0) {
      return (
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: '4px', lineHeight: '1.4', textAlign: 'left', whiteSpace: 'nowrap' }}>
          <span>Đã chuyển điểm ({transferredCount}/{displayedTestTypes.length || 3} trạm)</span>
        </div>
      );
    }
    
    return 'Đang chờ';
  };

  const handleSearchChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setSearchQuery(e.target.value);
    setCurrentPage(1);
  };

  const filteredStudents = useMemo(() => {
    return students.filter(s => {
      let match = true;
      if (debouncedSearchQuery) {
        let q = debouncedSearchQuery.trim();
        if (q.includes('|')) {
          q = q.split('|')[0].trim();
        }
        q = q.toLowerCase();
        const qNoAccent = removeAccents(q);
        
        const sName = s.name ? removeAccents(s.name.toLowerCase()) : '';
        const sCccd = s.cccd ? String(s.cccd).toLowerCase() : '';
        const sReg = s.registrationCode ? String(s.registrationCode).toLowerCase() : '';
        
        match = (sName.includes(qNoAccent) || sCccd.includes(q) || sReg.includes(q));
      }
      if (match && filterStatus !== 'ALL') {
        const st = getStudentStatusText(s);
        if (filterStatus === 'NOT_STARTED' && st !== 'Chưa thi') match = false;
        if (filterStatus === 'IN_PROGRESS' && st !== 'Đang thi') match = false;
        if (filterStatus === 'FINISHED' && st !== 'Đã kết thúc') match = false;
        if (filterStatus === 'TRANSFERRED' && st !== 'Đã chuyển điểm') match = false;
        if (filterStatus === 'COMPLETED' && st !== 'Hoàn thành bài thi') match = false;
      }
      return match;
    }).sort((a, b) => {
      const getWeight = (s: any) => {
        const myAssignments = assignments.filter((assignment: any) => assignment.courseId === s.courseId || (assignment.course && assignment.course.name === s.courseName) || s.RetakeSession?.some((rs: any) => rs.targetCourseId === assignment.courseId));
        if (myAssignments.length === 0) return 10;
        
        const myInProgressTr = s.testResults?.find((tr: any) => ['IN_PROGRESS', 'FINISHED', 'FAILED', 'PASSED'].includes(tr.status) && myAssignments.find(a => a.testType?.id === tr.testTypeId));
        if (myInProgressTr) return 1; // "Kết thúc" button
        
        const readyToStartAssignments = myAssignments.filter(a => {
          const tr = s.testResults?.find((t: any) => t.testTypeId === a.testType?.id);
          return tr && tr.status === 'CONFIRMED';
        });
        if (readyToStartAssignments.length > 0) return 2; // "Bắt đầu thi" button
        
        const unconfirmedAssignments = myAssignments.filter(a => {
          const tr = s.testResults?.find((t: any) => t.testTypeId === a.testType?.id);
          const isFailedByScore = tr && ['FINISHED', 'TRANSFERRED'].includes(tr.status) && tr.totalScore < (a.testType?.passingScore ?? 80);
          return !tr || ['Chưa thi', 'PENDING', 'FAILED', 'ABSENT'].includes(tr.status) || isFailedByScore;
        });
        if (unconfirmedAssignments.length > 0) return 3; // "Xác nhận thi" button

        const isTestingElsewhere = s.testResults?.some((tr: any) => {
          if (tr.status !== 'IN_PROGRESS') return false;
          const matchingAssignment = myAssignments.find(a => a.testType?.id === tr.testTypeId);
          if (matchingAssignment) return false;
          const alreadyDone = s.testResults?.some((otherTr: any) => otherTr.testTypeId === tr.testTypeId && ['TRANSFERRED', 'PASSED', 'FAILED', 'FINISHED'].includes(otherTr.status));
          return !alreadyDone;
        });
        if (isTestingElsewhere) return 4; // "Đang thi ở trạm khác" text
        
        const isConfirmed = myAssignments.some(a => {
          const tr = s.testResults?.find((t: any) => t.testTypeId === a.testType?.id);
          return tr && tr.status === 'CONFIRMED';
        });
        if (isConfirmed) return 5; // "Đã xác nhận" text

        const hasFinished = myAssignments.some(a => {
          const tr = s.testResults?.find((t: any) => t.testTypeId === a.testType?.id);
          return tr && (tr.status === 'FINISHED' || tr.status === 'TRANSFERRED');
        });
        if (hasFinished) return 6; // "Đã chuyển điểm" text
        
        const hasAbsent = myAssignments.some(a => {
          const tr = s.testResults?.find((t: any) => t.testTypeId === a.testType?.id);
          return tr && tr.status === 'ABSENT';
        });
        if (hasAbsent) return 7; // "Vắng" text

        return 8;
      };
      return getWeight(a) - getWeight(b);
    });
  }, [students, assignments, debouncedSearchQuery, filterStatus, displayedTestTypes]);

  const totalPages = Math.ceil(filteredStudents.length / itemsPerPage);
  const paginatedStudents = filteredStudents.slice((currentPage - 1) * itemsPerPage, currentPage * itemsPerPage);

  return (
    <AdminLayout user={user}>
      <div className="container">
        <div className="flex justify-between items-center mb-4" style={{ flexWrap: 'wrap', gap: '0.75rem' }}>
          <h2 style={{ margin: 0 }}>
            Danh sách Sát hạch {(user?.role === 'STATION_MANAGER' || user?.username === 'quantri') ? '(Trưởng trạm)' : (user?.role === 'EXAMINER' || user?.username === 'quantri') ? '(Giám khảo)' : ''}
          </h2>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
            {lastUpdated && (
              <span className="text-muted" style={{ fontSize: '0.82rem' }}>
                Cập nhật: {lastUpdated}
              </span>
            )}
            <button
              className="btn btn-light btn-sm"
              onClick={() => user?.id && fetchStudentsData(user, filterDate, true, true)}
              disabled={isRefreshing}
              style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', border: '1px solid var(--border)' }}
            >
              <RefreshCw size={14} className={isRefreshing ? 'animate-spin' : ''} />
              Làm mới
            </button>
          </div>
        </div>
        
        <div className="card" style={{ padding: '0' }}>
          <div style={{ padding: '1.5rem', borderBottom: '1px solid var(--border)', display: 'flex', flexWrap: 'wrap', gap: '1rem' }}>
            <div style={{ flex: 1, minWidth: '250px', display: 'flex', gap: '0.5rem' }}>
              <input 
                type="text" 
                className="form-control" 
                placeholder="Tìm kiếm theo Tên, CCCD hoặc Mã ĐK (Hỗ trợ quét mã CCCD)..." 
                value={searchQuery}
                onChange={handleSearchChange}
              />
              <button 
                className="btn btn-primary" 
                style={{ padding: '0 1rem', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
                onClick={() => setIsScannerOpen(true)}
                title="Quét mã QR trên thẻ CCCD"
              >
                <Scan size={20} />
              </button>
            </div>
            <div style={{ flex: 1, minWidth: '250px', display: 'flex', gap: '0.5rem' }}>
              <select className="form-control" value={filterStatus} onChange={(e) => { setFilterStatus(e.target.value); setCurrentPage(1); }} style={{ flex: 1 }}>
                <option value="ALL">Tất cả trạng thái</option>
                <option value="NOT_STARTED">Chưa thi</option>
                <option value="IN_PROGRESS">Đang thi</option>
                <option value="TRANSFERRED">Đã chuyển điểm</option>
                <option value="COMPLETED">Hoàn thành bài thi</option>
              </select>
              <input 
                type="date"
                className="form-control"
                value={filterDate}
                onChange={(e) => { setFilterDate(e.target.value); setCurrentPage(1); }}
                style={{ flex: 1 }}
              />
              <button
                type="button"
                className="btn btn-light btn-sm"
                onClick={() => {
                  setFilterDate(prev => prev ? '' : getLocalDateString());
                  setCurrentPage(1);
                }}
                style={{ whiteSpace: 'nowrap', border: '1px solid var(--border)' }}
                title={filterDate ? 'Xem tất cả ngày phân công' : 'Lọc theo ngày hôm nay'}
              >
                {filterDate ? 'Tất cả ngày' : 'Hôm nay'}
              </button>
            </div>
          </div>
          <div style={{ overflowX: 'auto' }}>
            <div className="table-responsive" style={{ width: "100%", overflowX: "auto" }}>
<table className="table" style={{ margin: 0 }}>
              <thead>
                <tr>
                  <th>STT</th>
                  <th style={{ position: 'sticky', left: 0, background: '#f8fafc', zIndex: 2, boxShadow: '2px 0 4px rgba(0,0,0,0.05)' }}>Họ và Tên</th>
                  <th>CCCD</th>
                  <th>Khóa đào tạo</th>
                  <th>Số xe</th>
                  <th>Thời gian thực hiện</th>
                  <th>Trạng thái</th>
                  {displayedTestTypes.map((tt: any) => (
                    <th key={tt.id} style={{ textAlign: 'center' }}>{tt.name}</th>
                  ))}
                  {(user?.role === 'STATION_MANAGER' || user?.role === 'MANAGER' || user?.role === 'ADMIN' || user?.username === 'quantri') && <th className="sticky-col-right" style={{ textAlign: 'right' }}>Thao tác</th>}
                </tr>
              </thead>
              <tbody>
                {paginatedStudents.map((s, index) => (
                  <tr key={s.id}>
                    <td>{(currentPage - 1) * itemsPerPage + index + 1}</td>
                    <td style={{ position: 'sticky', left: 0, background: 'var(--card-bg, white)', zIndex: 1, boxShadow: '2px 0 4px rgba(0,0,0,0.05)' }}><strong>{toTitleCase(s.name)}</strong></td>
                    <td>{s.cccd}</td>
                    <td>{s.courseName || (s.course && s.course.name) || '-'}</td>
                    <td style={{ fontWeight: 'bold', color: 'var(--primary)' }}>
                      {(() => {
                        if (!s.testResults || s.testResults.length === 0) return '-';
                        let targetTr = s.testResults.find((tr: any) => tr.status === 'IN_PROGRESS');
                        if (!targetTr) {
                          const completed = s.testResults.filter((tr: any) => ['FINISHED', 'TRANSFERRED', 'PASSED', 'FAILED'].includes(tr.status));
                          if (completed.length > 0) {
                            targetTr = completed.sort((a: any, b: any) => new Date(b.endTime || 0).getTime() - new Date(a.endTime || 0).getTime())[0];
                          }
                        }
                        if (targetTr && targetTr.vehicleId) {
                           const v = vehicles.find(v => v.id === targetTr.vehicleId);
                           return v ? v.name : (targetTr.vehicle?.name || targetTr.vehicleId);
                        }
                        return '-';
                      })()}
                    </td>
                    <td>
                      {(() => {
                        if (!s.testResults || s.testResults.length === 0) return '-';
                        
                        let targetTr = s.testResults.find((tr: any) => tr.status === 'IN_PROGRESS');
                        if (!targetTr) {
                          const completed = s.testResults.filter((tr: any) => tr.status === 'FINISHED' || tr.status === 'TRANSFERRED');
                          if (completed.length > 0) {
                            targetTr = completed.sort((a: any, b: any) => new Date(b.endTime || 0).getTime() - new Date(a.endTime || 0).getTime())[0];
                          }
                        }

                        if (targetTr && targetTr.startTime) {
                          const start = new Date(targetTr.startTime).getTime();
                          const end = targetTr.endTime ? new Date(targetTr.endTime).getTime() : Date.now();
                          const diffMs = Math.max(0, end - start);
                          const diffMinutes = Math.floor(diffMs / 60000);
                          const diffSeconds = Math.floor((diffMs % 60000) / 1000);
                          
                          let timeStr = diffMinutes > 0 ? `${diffMinutes} phút ${diffSeconds} giây` : `${diffSeconds} giây`;
                          
                          if (targetTr.status === 'IN_PROGRESS') {
                            return <span style={{ color: 'var(--primary)', fontWeight: '500' }}>{timeStr} (đang thi)</span>;
                          }
                          return <span style={{ fontWeight: '500' }}>{timeStr}</span>;
                        }
                        
                        return '-';
                      })()}
                    </td>
                    <td>
                      <div className={`badge ${getStudentStatusText(s) === 'Đang thi' ? 'badge-primary' : (['Đã chuyển điểm', 'Hoàn thành bài thi'].includes(getStudentStatusText(s)) ? 'badge-success' : 'badge-secondary')}`} style={{ display: 'inline-flex', padding: '0.4rem 0.6rem' }}>
                        {getStudentStatus(s)}
                      </div>
                    </td>
                    {displayedTestTypes.map((tt: any) => (
                      <td key={tt.id} style={{ textAlign: 'center', fontWeight: 'bold' }}>
                        {(() => {
                          const tr = s.testResults?.find((t: any) => t.testTypeId === tt.id);
                          if (!tr) return '-';
                          if ((user?.role !== 'ADMIN' && user?.username !== 'quantri') && (user?.role !== 'MANAGER' && user?.username !== 'quantri')) {
                            const myAssignment = assignments.find((a: any) => a.courseId === s.courseId || (a.course && a.course.name === s.courseName) || s.RetakeSession?.some((rs: any) => rs.targetCourseId === a.courseId));
                            if (myAssignment?.testType?.id !== tr.testTypeId) return <span className="text-muted" style={{ fontWeight: 'normal', fontSize: '0.9em' }}>Ẩn</span>;
                          }
                          if (tr.status === 'ABSENT') return <span className="text-muted">Vắng</span>;
                          if (['PENDING', 'CONFIRMED', 'Chưa thi', 'IN_PROGRESS'].includes(tr.status)) return '-';
                          return <span style={{ color: (tr.status === 'FAILED' || tr.totalScore < (tt.passingScore ?? 80)) ? 'var(--danger)' : 'inherit' }}>{tr.totalScore}</span>;
                        })()}
                      </td>
                    ))}
                    {(user?.role === 'STATION_MANAGER' || user?.role === 'MANAGER' || user?.role === 'ADMIN' || user?.username === 'quantri') && (
                      <td className="sticky-col-right" style={{ textAlign: 'right' }}>
                        {(() => {
                          const myAssignments = assignments.filter((a: any) => a.courseId === s.courseId || (a.course && a.course.name === s.courseName) || s.RetakeSession?.some((rs: any) => rs.targetCourseId === a.courseId));
                          if (myAssignments.length === 0) return null;

                          const myInProgressTr = s.testResults?.find((tr: any) => ['IN_PROGRESS', 'FINISHED', 'FAILED', 'PASSED'].includes(tr.status) && myAssignments.find(a => a.testType?.id === tr.testTypeId));
                          const isTestingElsewhere = s.testResults?.some((tr: any) => {
        if (tr.status !== 'IN_PROGRESS') return false;
        const matchingAssignment = myAssignments.find(a => a.testType?.id === tr.testTypeId);
        if (matchingAssignment) return false;
        // If there's another record for this same testTypeId that is already completed/transferred, it's a zombie record, not actively testing
        const alreadyDone = s.testResults?.some((otherTr: any) => otherTr.testTypeId === tr.testTypeId && ['TRANSFERRED', 'PASSED', 'FAILED', 'FINISHED'].includes(otherTr.status));
        return !alreadyDone;
      });

                          if (isTestingElsewhere && !myInProgressTr) {
                            return <span className="text-muted small">Đang thi ở trạm khác</span>;
                          }

                          if (myInProgressTr) {
                            const inProgressTestType = myAssignments.find(a => a.testType?.id === myInProgressTr.testTypeId)?.testType;
                            return (
                              <button 
                                className="btn" 
                                style={{ padding: '0.3rem 0.8rem', display: 'inline-flex', alignItems: 'center', gap: '5px', background: '#10b981', color: 'white' }}
                                onClick={() => handleEndTest(s)}
                              >
                                <CheckCircle size={16} /> Kết thúc {myAssignments.length > 1 ? `(${inProgressTestType?.name})` : ''}
                              </button>
                            );
                          }

                          const unconfirmedAssignments = myAssignments.filter(a => {
                            const tr = s.testResults?.find((t: any) => t.testTypeId === a.testType?.id);
                            const isFailedByScore = tr && ['FINISHED', 'TRANSFERRED'].includes(tr.status) && tr.totalScore < (a.testType?.passingScore ?? 80);
                            return !tr || ['Chưa thi', 'PENDING', 'FAILED', 'ABSENT'].includes(tr.status) || isFailedByScore;
                          });
                          
                          const readyToStartAssignments = myAssignments.filter(a => {
                            const tr = s.testResults?.find((t: any) => t.testTypeId === a.testType?.id);
                            return tr && tr.status === 'CONFIRMED';
                          });

                          const isManagerOrAdmin = user?.role === 'MANAGER' || user?.role === 'ADMIN' || user?.username === 'quantri';

                          if (isManagerOrAdmin && unconfirmedAssignments.length > 0) {
                            return (
                              <div style={{ display: 'flex', flexDirection: 'row', gap: '5px', justifyContent: 'center' }}>
                                <button 
                                  className="btn btn-primary" 
                                  style={{ padding: '0.4rem 0.6rem', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}
                                  title="Xác nhận thi"
                                  onClick={() => handleConfirmTest(s)}
                                >
                                  <CheckCircle size={18} />
                                </button>
                                <button 
                                  className="btn btn-secondary" 
                                  style={{ padding: '0.4rem 0.6rem', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}
                                  title="Vắng"
                                  onClick={() => handleMarkAbsent(s)}
                                >
                                  <UserX size={18} />
                                </button>
                              </div>
                            );
                          }

                          if (user?.role === 'STATION_MANAGER' && readyToStartAssignments.length > 0) {
                            return (
                              <div style={{ display: 'flex', flexDirection: 'row', gap: '5px', justifyContent: 'center' }}>
                                <button 
                                  className="btn btn-primary" 
                                  style={{ padding: '0.4rem 0.6rem', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}
                                  title="Bắt đầu thi"
                                  onClick={() => openStartTestModal(s)}
                                >
                                  <Play size={18} />
                                </button>
                                <button 
                                  className="btn btn-secondary" 
                                  style={{ padding: '0.4rem 0.6rem', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}
                                  title="Vắng"
                                  onClick={() => {
                                    setConfirmAction({
                                      isOpen: true,
                                      title: 'Xác nhận vắng thi',
                                      message: `Xác nhận đánh dấu vắng thi cho ${s.name}?`,
                                      onConfirm: () => {
                                        handleMarkAbsent(s);
                                        setConfirmAction(null);
                                      }
                                    });
                                  }}
                                >
                                  <UserX size={18} />
                                </button>
                              </div>
                            );
                          }

                          const hasFinished = myAssignments.some(a => {
                            const tr = s.testResults?.find((t: any) => t.testTypeId === a.testType?.id);
                            return tr && (tr.status === 'FINISHED' || tr.status === 'TRANSFERRED');
                          });
                          
                          const hasAbsent = myAssignments.some(a => {
                            const tr = s.testResults?.find((t: any) => t.testTypeId === a.testType?.id);
                            return tr && tr.status === 'ABSENT';
                          });
                          
                          const isConfirmed = myAssignments.some(a => {
                            const tr = s.testResults?.find((t: any) => t.testTypeId === a.testType?.id);
                            return tr && tr.status === 'CONFIRMED';
                          });

                          if (hasFinished) {
                             return <span className="text-success small">Đã chuyển điểm</span>;
                          } else if (hasAbsent) {
                             return <span className="text-muted small">Vắng</span>;
                          } else if (isManagerOrAdmin && isConfirmed) {
                             return <span className="text-primary small">Đã xác nhận</span>;
                          }

                          return null;
                        })()}
                      </td>
                    )}
                  </tr>
                ))}
                {filteredStudents.length === 0 && (
                  <tr>
                    <td colSpan={6} className="text-center text-muted" style={{ padding: '2rem' }}>
                      {user?.role === 'STATION_MANAGER' 
                        ? 'Chưa có thông tin xác nhận từ quản lý.' 
                        : 'Chưa có học viên nào được phân công.'}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
</div>
          </div>
          
          {totalPages > 1 && (
            <div className="pagination-wrapper mt-4">
              <Pagination 
                currentPage={currentPage}
                totalPages={totalPages}
                onPageChange={setCurrentPage}
                totalItems={filteredStudents.length}
                itemsPerPage={itemsPerPage}
              />
            </div>
          )}
        </div>

        {/* Modal Start Test */}
        {isModalOpen && (
          <div className="modal-overlay" style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, background: 'rgba(0,0,0,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000 }}>
            <div className="card" style={{ width: '100%', maxWidth: '400px' }}>
              <h3 className="mb-4">Bắt đầu thi</h3>
              <p>Học viên: <strong>{selectedStudent?.name}</strong></p>
              
              <div style={{ padding: '10px', background: '#f5f7fa', borderRadius: '4px', marginBottom: '15px' }}>
                <p style={{ margin: '0 0 5px 0' }}>Trạm thi:</p>
                {availableAssignments && availableAssignments.length > 1 ? (
                  <select 
                    className="form-control"
                    value={selectedAssignment?.id || ''}
                    onChange={(e) => {
                      const ast = availableAssignments.find(a => a.id === Number(e.target.value));
                      if (ast) {
                        setSelectedAssignment(ast);
                        setSelectedTestType(ast.testType);
                        setSelectedVehicleId(null);
                      }
                    }}
                    style={{ marginBottom: '10px' }}
                  >
                    {availableAssignments.map(a => (
                      <option key={a.id} value={a.id}>{a.testType?.name}</option>
                    ))}
                  </select>
                ) : (
                  <>
                    <p style={{ margin: '0 0 10px 0' }}><strong>{selectedTestType?.name}</strong></p>
                  </>
                )}
                <p style={{ margin: 0, fontSize: '0.9rem', color: 'var(--text-light)' }}>{selectedTestType?.description}</p>
              </div>

              <div className="form-group mt-3">
                <label>Tìm chọn Số Xe <Car size={14} style={{ display: 'inline', marginLeft: '5px' }}/></label>
                <Select
                  options={
                    (selectedAssignment?.vehicles?.length > 0 ? selectedAssignment.vehicles : vehicles)
                      .filter((v: any) => {
                         const inProgressCount = students.flatMap(s => s.testResults || [])
                            .filter((tr: any) => tr.status === 'IN_PROGRESS' && tr.vehicleId === v.id).length;
                         
                         const isDuongTruong = selectedTestType?.name?.toLowerCase().includes('đường trường');
                         const maxCount = isDuongTruong ? 4 : 1;
                         return inProgressCount < maxCount;
                      })
                      .map((v: any) => ({ value: v.id, label: `${v.name} ${v.brand ? `(${v.brand})` : ''}` }))
                  }
                  value={vehicles.filter(v => v.id === selectedVehicleId).map(v => ({ value: v.id, label: `${v.name} ${v.brand ? `(${v.brand})` : ''}` }))[0] || null}
                  onChange={(selectedOption) => setSelectedVehicleId(selectedOption ? selectedOption.value : null)}
                  placeholder="-- Gõ để tìm xe --"
                  isClearable
                  isSearchable
                  noOptionsMessage={() => "Không tìm thấy xe phù hợp (hoặc đang bận)"}
                />
              </div>

              <div style={{ display: 'flex', gap: '10px', justifyContent: 'flex-end', marginTop: '1.5rem' }}>
                <button className="btn" style={{ background: '#eee', color: '#333' }} onClick={() => setIsModalOpen(false)}>Hủy</button>
                <button className="btn btn-primary" onClick={handleStartTest}>Xác nhận & Bắt đầu</button>
              </div>
            </div>
          </div>
        )}
      </div>

      <ConfirmModal
        isOpen={confirmAction?.isOpen || false}
        title={confirmAction?.title || ''}
        message={confirmAction?.message || ''}
        onConfirm={confirmAction?.onConfirm || (() => {})}
        onCancel={() => setConfirmAction(null)}
      />

      {isScannerOpen && (
        <div style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, background: 'rgba(0,0,0,0.85)', zIndex: 9999, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center' }}>
          <div style={{ position: 'relative', width: '90%', maxWidth: '500px' }}>
            <h3 style={{ color: '#fff', textAlign: 'center', marginBottom: '0.5rem', fontSize: '1.25rem', fontWeight: '500' }}>
              Di chuyển camera đến mã QR
            </h3>
            <p style={{ color: 'rgba(255,255,255,0.7)', textAlign: 'center', marginBottom: '2rem', fontSize: '0.9rem' }}>
              Hệ thống sẽ tự động nhận diện và quét mã trên thẻ CCCD
            </p>
            
            <div style={{ position: 'relative', borderRadius: '16px', overflow: 'hidden', background: '#000', boxShadow: '0 0 0 2px rgba(255,255,255,0.2)' }}>
              <div id="qr-reader" style={{ width: '100%', border: 'none' }}></div>
              <div style={{ position: 'absolute', top: '10%', left: '10%', right: '10%', bottom: '10%', border: '2px dashed rgba(255,255,255,0.6)', borderRadius: '12px', pointerEvents: 'none', zIndex: 5 }}></div>
              <div className="scanner-line"></div>
            </div>
            
            <div style={{ marginTop: '2rem', textAlign: 'center' }}>
              <button 
                onClick={() => setIsScannerOpen(false)}
                style={{
                  background: 'rgba(255,255,255,0.2)',
                  color: '#fff',
                  border: 'none',
                  padding: '12px 32px',
                  borderRadius: '30px',
                  fontSize: '1rem',
                  fontWeight: '500',
                  backdropFilter: 'blur(10px)',
                  cursor: 'pointer'
                }}
              >
                Hủy quét
              </button>
            </div>
          </div>
          
          <style>
            {`
              #qr-reader video {
                object-fit: cover;
                border-radius: 16px;
                width: 100% !important;
                display: block;
              }
              #qr-shaded-region {
                border-color: rgba(0, 0, 0, 0.6) !important;
              }
              .scanner-line {
                position: absolute;
                left: 15%;
                width: 70%;
                height: 2px;
                background: #4ade80;
                box-shadow: 0 0 10px #4ade80, 0 0 20px #4ade80;
                animation: scan 2s infinite linear;
                z-index: 10;
              }
              @keyframes scan {
                0% { top: 15%; opacity: 0; }
                10% { opacity: 1; }
                90% { opacity: 1; }
                100% { top: 85%; opacity: 0; }
              }
            `}
          </style>
        </div>
      )}
    </AdminLayout>
  );
};

export default StationTesting;
