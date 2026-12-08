import { formatTimeDisplay } from "../utils/dateUtils";

import { formatDateDisplay } from '../utils/dateUtils';
import { useEffect, useState, useMemo, useCallback } from 'react';
import axios from 'axios';
import { Play, CheckCircle, Plus, Minus, RefreshCw } from 'lucide-react';
import toast from 'react-hot-toast';
import AdminLayout from '../components/AdminLayout';
import { API_BASE_URL } from '../config';
import { useSmartPolling } from '../hooks/useSmartPolling';

const ExaminerDashboard = () => {
  const [students, setStudents] = useState<any[]>([]);
  const [user, setUser] = useState<any>(null);
  
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [selectedStudent, setSelectedStudent] = useState<any>(null);
  const [criteria, setCriteria] = useState<any[]>([]);
  const [combinedExams, setCombinedExams] = useState<any[]>([]);
  const [errors, setErrors] = useState<{ [criterionId: number]: number }>({});
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [baseScore, setBaseScore] = useState<number>(100);

  const [searchQuery, setSearchQuery] = useState('');
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [lastUpdated, setLastUpdated] = useState('');

  useEffect(() => {
    const u = localStorage.getItem('user');
    if (u) {
      const parsedUser = JSON.parse(u);
      setUser(parsedUser);
    }
  }, []);

  const fetchData = useCallback(async (examinerId: number, showError = true, manual = false) => {
    if (manual) setIsRefreshing(true);
    try {
      const res = await axios.get(`${API_BASE_URL}/api/examiner/students?examinerId=${examinerId}`);
      setStudents(res.data);
      setLastUpdated(new Date().toLocaleTimeString('vi-VN', { hour12: false }));
    } catch (e) {
      console.error(e);
      if (showError) toast.error('Lỗi lấy danh sách học viên');
    } finally {
      if (manual) setIsRefreshing(false);
    }
  }, []);

  useSmartPolling(
    () => {
      if (user?.id) return fetchData(user.id, false);
    },
    {
      enabled: Boolean(user?.id) && !isModalOpen,
      intervalMs: 4000,
      fetchOnMount: true,
      fetchOnFocus: true
    }
  );

  const handleStartExamClick = (student: any) => {
    let examToStart = student.currentExam;
    if (!student.isCombinedExam && student.allAvailableExams && student.allAvailableExams.length > 1) {
      examToStart = student.allAvailableExams[0];
    }
    startExam(student, examToStart);
  };

  const startExam = async (student: any, selectedExam: any) => {
    try {
      const payload: any = {
        studentId: student.id,
        testTypeId: student.currentExam.testTypeId,
        examinerId: user.id
      };
      
      if (student.isCombinedExam) {
        payload.examIds = student.allExams.map((e: any) => e.id);
      } else {
        payload.examId = selectedExam.id;
      }

      await axios.post(`${API_BASE_URL}/api/examiner/start-exam`, payload);
      toast.success('Đã bắt đầu chấm bài thi');
      
      const updatedStudent = { 
        ...student,
        currentExam: selectedExam,
        currentProgress: { status: 'IN_PROGRESS', startTime: new Date() } 
      };
      openGradingModal(updatedStudent);

      fetchData(user.id, false);
    } catch (e) {
      toast.error('Lỗi khi bắt đầu chấm');
    }
  };

  const openGradingModal = async (student: any) => {
    setSelectedStudent(student);
    setErrors({});
    
    const tr = student.testResults?.find((r: any) => r.id === student.testResultId);
    setBaseScore(tr ? tr.totalScore : (student.testType?.maxScore || 100));
    
    setIsModalOpen(true);
    
    try {
      if (student.isCombinedExam) {
        const res = await axios.get(`${API_BASE_URL}/api/examiner/criteria/test-type/${student.currentExam.testTypeId}`);
        setCombinedExams(res.data);
        const flatCriteria = res.data.flatMap((e: any) => e.criteria);
        setCriteria(flatCriteria);
      } else {
        setCombinedExams([]);
        const res = await axios.get(`${API_BASE_URL}/api/examiner/criteria/${student.currentExam.id}`);
        setCriteria(res.data);
      }
    } catch (e) {
      toast.error('Lỗi lấy tiêu chí chấm điểm');
    }
  };

  const updateErrorCount = (criterion: any, delta: number) => {
    if (delta > 0) {
      if ('speechSynthesis' in window) {
        window.speechSynthesis.cancel();
        const text = `Lỗi: ${criterion.name}, trừ ${criterion.pointsToDeduct} điểm`;
        const utterance = new SpeechSynthesisUtterance(text);
        utterance.lang = 'vi-VN';
        
        const voices = window.speechSynthesis.getVoices();
        const viVoices = voices.filter(v => v.lang.includes('vi'));
        
        if (viVoices.length > 0) {
          const preferredVoice = viVoices.find(v => 
            v.name.toLowerCase().includes('hoaimy') || 
            v.name.toLowerCase().includes('ho chi minh') ||
            v.name.toLowerCase().includes('female') ||
            v.name.toLowerCase().includes('nữ')
          );
          utterance.voice = preferredVoice || viVoices[0];
        }
        
        utterance.pitch = 1.2;
        utterance.rate = 0.95;
        
        window.speechSynthesis.speak(utterance);
      }
    }

    setErrors(prev => {
      const current = prev[criterion.id] || 0;
      const next = current + delta;
      if (next < 0) return prev;
      return { ...prev, [criterion.id]: next };
    });
  };

  const handleSubmitExam = async () => {
    if (!selectedStudent || isSubmitting) return;
    setIsSubmitting(true);
    
    const errorsList = Object.entries(errors).map(([cId, count]) => ({
      criterionId: Number(cId),
      errorCount: count
    }));
    
    try {
      const payload: any = {
        studentId: selectedStudent.id,
        testTypeId: selectedStudent.currentExam.testTypeId,
        examinerId: user.id,
        errors: errorsList
      };

      if (selectedStudent.isCombinedExam) {
        payload.examIds = selectedStudent.allExams.map((e: any) => e.id);
      } else {
        payload.examId = selectedStudent.currentExam.id;
      }

      await axios.post(`${API_BASE_URL}/api/examiner/submit-exam`, payload);
      
      toast.success('Đã hoàn thành bài thi!');
      setIsModalOpen(false);
      
      setStudents(prev => prev.filter(s => s.id !== selectedStudent.id));
      fetchData(user.id, false);
      
    } catch (e) {
      toast.error('Lỗi lưu điểm');
    } finally {
      setIsSubmitting(false);
    }
  };

  const filteredStudents = useMemo(() => {
    return students.filter((s: any) => 
      s.name.toLowerCase().includes(searchQuery.toLowerCase()) || 
      s.cccd.includes(searchQuery) ||
      s.currentExam?.name.toLowerCase().includes(searchQuery.toLowerCase())
    );
  }, [students, searchQuery]);

  const currentScore = useMemo(() => {
    let deducted = 0;
    for (const c of criteria) {
      const count = errors[c.id] || 0;
      deducted += count * c.pointsToDeduct;
    }
    return baseScore - deducted;
  }, [baseScore, criteria, errors]);

  return (
    <AdminLayout user={user}>
      <div className="card mb-4" style={{ borderRadius: '15px' }}>
        <div className="d-flex justify-content-between align-items-center mb-4 flex-wrap gap-2">
          <h3 className="mb-0" style={{ color: 'var(--primary)', fontWeight: 'bold' }}>Sát hạch (Giám khảo: {user?.name})</h3>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
            {lastUpdated && (
              <span className="text-muted" style={{ fontSize: '0.82rem' }}>
                Cập nhật: {lastUpdated}
              </span>
            )}
            <button
              className="btn btn-light btn-sm"
              onClick={() => user?.id && fetchData(user.id, true, true)}
              disabled={isRefreshing}
              style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', border: '1px solid var(--border)' }}
            >
              <RefreshCw size={14} className={isRefreshing ? 'animate-spin' : ''} />
              Làm mới
            </button>
          </div>
        </div>
        
        <div className="row mb-4">
          <div className="col-md-12">
            <input 
              type="text" 
              className="form-control" 
              placeholder="Tìm kiếm theo Tên, CCCD hoặc Bài thi..." 
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
            />
          </div>
        </div>

        <div className="table-responsive" style={{ minHeight: '400px' }}>
          <table className="table table-hover align-middle">
            <thead className="table-light">
              <tr>
                <th style={{ width: '5%' }}>STT</th>
                <th style={{ width: '15%' }}>Họ và Tên</th>
                <th style={{ width: '10%' }}>CCCD</th>
                <th style={{ width: '10%' }}>Số xe</th>
                <th style={{ width: '15%' }}>Khóa đào tạo</th>
                <th style={{ width: '10%' }}>Thời gian thực hiện</th>
                <th style={{ width: '15%' }}>Bài thi hiện tại</th>
                <th style={{ width: '15%' }}>Trạng thái</th>
                <th style={{ width: '5%' }}>Điểm thi</th>
                <th style={{ width: '10%', textAlign: 'center' }} className="sticky-col-right">Thao tác</th>
              </tr>
            </thead>
            <tbody>
              {filteredStudents.length === 0 ? (
                <tr><td colSpan={10} className="text-center">Không có học viên nào đang chờ phần thi của bạn.</td></tr>
              ) : filteredStudents.map((s: any, index: number) => {
                const tr = s.testResults?.find((r: any) => r.id === s.testResultId);
                const score = tr ? tr.totalScore : (s.testType?.maxScore || 100);
                
                let statusInfo = <span className="text-muted">Đang chờ chấm...</span>;
                if (s.currentProgress && s.currentProgress.status === 'IN_PROGRESS') {
                  const startTimeStr = s.currentProgress.startTime ? formatTimeDisplay(s.currentProgress.startTime) : '';
                  statusInfo = (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '2px', lineHeight: '1.2' }}>
                      <span style={{ color: 'var(--primary)', fontWeight: 'bold' }}>Đang chấm</span>
                      {startTimeStr && <span style={{ fontSize: '0.85em', opacity: 0.9 }}>Bắt đầu: {startTimeStr}</span>}
                    </div>
                  );
                }
                
                return (
                  <tr key={s.id}>
                    <td>{index + 1}</td>
                    <td style={{ fontWeight: '600' }}>{s.name}</td>
                    <td>{s.cccd}</td>
                    <td><span className="badge badge-info">{s.vehicle?.name || '-'}</span></td>
                    <td>{s.course?.name || s.courseName || '-'}</td>
                    <td>{s.assignmentDate ? formatDateDisplay(s.assignmentDate) : '-'}</td>
                    <td>
                      <div className="badge badge-primary" style={{ display: 'inline-flex', padding: '0.4rem 0.6rem', fontSize: '0.9rem' }}>
                        {s.currentExam?.name || '-'}
                      </div>
                    </td>
                    <td>{statusInfo}</td>
                    <td style={{ fontWeight: 'bold' }}>{s.showScore !== false ? score : <span className="text-muted" style={{ fontStyle: 'italic' }}>Ẩn</span>}</td>
                    <td className="sticky-col-right" style={{ textAlign: 'center' }}>
                      {(!s.currentProgress || s.currentProgress.status === 'PENDING') ? (
                        <button 
                          className="btn btn-primary d-flex align-items-center rounded-pill px-3 shadow-sm"
                          onClick={() => handleStartExamClick(s)}
                        >
                          Bắt đầu chấm
                        </button>
                      ) : (
                        <button 
                          className="btn btn-primary btn-sm rounded-pill px-3"
                          onClick={() => openGradingModal(s)}
                        >
                          <Play size={16} className="me-1" /> Chấm điểm
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {isModalOpen && selectedStudent && (
        <div className="modal-backdrop" style={{
          position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
          backgroundColor: 'rgba(0,0,0,0.5)', zIndex: 1050,
          display: 'flex', alignItems: 'flex-start', justifyContent: 'center', padding: '1rem', overflowY: 'auto'
        }}>
          <div className="modal-content" style={{
            background: 'white', padding: '2rem', borderRadius: '15px',
            width: '100%', maxWidth: '800px', maxHeight: '100vh', overflowY: 'auto',
            boxShadow: '0 10px 30px rgba(0,0,0,0.2)'
          }}>
            <div className="flex justify-between items-center mb-4">
              <h4 style={{ margin: 0, color: 'var(--primary)' }}>
                Chấm điểm: {selectedStudent.name}
              </h4>
              <button className="btn btn-light" onClick={() => setIsModalOpen(false)}>Đóng</button>
            </div>
            
            <div className="mb-4 text-center">
              <h5>{selectedStudent.currentExam?.name}</h5>
              {selectedStudent.showScore !== false ? (
                <>
                  <h1 style={{ 
                    fontSize: '4rem', 
                    color: currentScore >= (selectedStudent.testType?.passingScore ?? 80) ? 'var(--success)' : 'var(--danger)',
                    margin: '1rem 0'
                  }}>
                    {currentScore}
                  </h1>
                  <p className="text-muted">Tổng điểm hiện tại</p>
                </>
              ) : (
                <div style={{ margin: '2rem 0', padding: '1rem', background: '#f8f9fa', borderRadius: '8px' }}>
                  <span className="text-muted" style={{ fontStyle: 'italic' }}>Điểm hiện tại đang được ẩn để đảm bảo tính khách quan.</span>
                </div>
              )}
            </div>

            {selectedStudent.isCombinedExam ? (
              <div className="d-flex flex-column gap-4">
                {combinedExams.map(exam => (
                  <div key={exam.id}>
                    <h5 className="mb-3 border-bottom pb-2" style={{ color: 'var(--primary)' }}>{exam.name}</h5>
                    {(!exam.criteria || exam.criteria.length === 0) ? (
                      <div className="text-muted mb-3">Không có lỗi trừ điểm.</div>
                    ) : (
                      <table className="table table-bordered mb-0" style={{ tableLayout: 'fixed', width: '100%' }}>
                        <tbody>
                        {exam.criteria.map((c: any) => {
                          const errCount = errors[c.id] || 0;
                          return (
                            <tr key={c.id}>
                              <td style={{ verticalAlign: 'middle', padding: '12px', wordWrap: 'break-word', whiteSpace: 'normal' }}>
                                <div style={{ fontWeight: '600', fontSize: '0.95rem', lineHeight: '1.3' }}>{c.name}</div>
                                <div className="text-danger small mt-1">Trừ {c.pointsToDeduct} điểm / lỗi</div>
                              </td>
                              <td style={{ width: '130px', verticalAlign: 'middle', padding: '12px', textAlign: 'center' }}>
                                <div className="d-flex align-items-center justify-content-center" style={{ gap: '8px' }}>
                                  <button 
                                    className="btn btn-light p-0 d-flex align-items-center justify-content-center" 
                                    style={{ width: '38px', height: '38px', backgroundColor: '#f1f3f5', border: 'none', borderRadius: '8px', flexShrink: 0 }}
                                    onClick={() => updateErrorCount(c, -1)}
                                    disabled={errCount === 0}
                                  >
                                    <Minus size={20} />
                                  </button>
                                  <span style={{ fontSize: '1.25rem', fontWeight: 'bold', minWidth: '24px', textAlign: 'center' }}>
                                    {errCount}
                                  </span>
                                  <button 
                                    className="btn btn-light p-0 d-flex align-items-center justify-content-center" 
                                    style={{ width: '38px', height: '38px', backgroundColor: '#f1f3f5', border: 'none', borderRadius: '8px', flexShrink: 0 }}
                                    onClick={() => updateErrorCount(c, 1)}
                                  >
                                    <Plus size={20} />
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                        </tbody>
                      </table>
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <>
                <h5 className="mb-3 border-bottom pb-2">Tiêu chí trừ điểm</h5>
                
                {criteria.length === 0 ? (
                  <div className="text-center text-muted my-4">Chưa có tiêu chí nào cho bài thi này.</div>
                ) : (
                  <table className="table table-bordered mb-0" style={{ tableLayout: 'fixed', width: '100%' }}>
                    <tbody>
                    {criteria.map(c => {
                      const errCount = errors[c.id] || 0;
                      return (
                        <tr key={c.id}>
                          <td style={{ verticalAlign: 'middle', padding: '12px', wordWrap: 'break-word', whiteSpace: 'normal' }}>
                            <div style={{ fontWeight: '600', fontSize: '0.95rem', lineHeight: '1.3' }}>{c.name}</div>
                            <div className="text-danger small mt-1">Trừ {c.pointsToDeduct} điểm / lỗi</div>
                          </td>
                          <td style={{ width: '130px', verticalAlign: 'middle', padding: '12px', textAlign: 'center' }}>
                            <div className="d-flex align-items-center justify-content-center" style={{ gap: '8px' }}>
                              <button 
                                className="btn btn-light p-0 d-flex align-items-center justify-content-center" 
                                style={{ width: '38px', height: '38px', backgroundColor: '#f1f3f5', border: 'none', borderRadius: '8px', flexShrink: 0 }}
                                onClick={() => updateErrorCount(c, -1)}
                                disabled={errCount === 0}
                              >
                                <Minus size={20} />
                              </button>
                              <span style={{ fontSize: '1.25rem', fontWeight: 'bold', minWidth: '24px', textAlign: 'center' }}>
                                {errCount}
                              </span>
                              <button 
                                className="btn btn-light p-0 d-flex align-items-center justify-content-center" 
                                style={{ width: '38px', height: '38px', backgroundColor: '#f1f3f5', border: 'none', borderRadius: '8px', flexShrink: 0 }}
                                onClick={() => updateErrorCount(c, 1)}
                              >
                                <Plus size={20} />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                    </tbody>
                  </table>
                )}
              </>
            )}

            <div className="mt-4 pt-3 border-top d-flex justify-content-center">
              <button 
                className="btn btn-success rounded-pill px-4 py-2" 
                style={{ fontSize: '1.1rem', fontWeight: 'bold', width: '100%' }}
                onClick={handleSubmitExam}
                disabled={isSubmitting}
              >
                <CheckCircle size={20} className="me-2" /> 
                {isSubmitting ? 'Đang lưu...' : 'Hoàn thành bài thi'}
              </button>
            </div>
          </div>
        </div>
      )}

    </AdminLayout>
  );
};

export default ExaminerDashboard;
