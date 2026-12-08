import { Router } from 'express';
import prisma from '../_prisma';

const router = Router();

// Lấy danh sách các ca tập khả dụng cho đăng ký
router.get('/sessions', async (req, res) => {
  try {
    const { upcomingOnly } = req.query;
    const where: any = {};

    if (upcomingOnly === 'true') {
      const vnTimeString = new Date().toLocaleString('en-US', { timeZone: 'Asia/Ho_Chi_Minh' });
      const vnTime = new Date(vnTimeString);
      const vnYear = vnTime.getFullYear();
      const vnMonth = String(vnTime.getMonth() + 1).padStart(2, '0');
      const vnDate = String(vnTime.getDate()).padStart(2, '0');
      // Subtract 1 day buffer for timezone safety; frontend filters exact local date
      const todayMinusBuffer = new Date(`${vnYear}-${vnMonth}-${vnDate}T00:00:00+07:00`);
      todayMinusBuffer.setDate(todayMinusBuffer.getDate() - 1);
      where.date = { gte: todayMinusBuffer };
    }

    const sessions = await prisma.trainingSession.findMany({
      where,
      include: {
        trainingGround: true,
        trainingShift: true,
        registrations: {
          include: {
            user: {
              select: { id: true, name: true, username: true, email: true, phone: true, role: true }
            }
          }
        }
      },
      orderBy: { date: 'desc' }
    });
    
    res.json(sessions);
  } catch (error) { 
    console.error(error);
    res.status(500).json({ error: 'Server error' }); 
  }
});

// Người dùng đăng ký xe
router.post('/register', async (req, res) => {
  const { trainingSessionId, vehicle, userId, isAdminAction } = req.body;
  try {
    // 1. Kiểm tra session có tồn tại và trong thời gian mở đăng ký không
    const session = await prisma.trainingSession.findUnique({
      where: { id: Number(trainingSessionId) }
    });
    
    if (!session) {
      return res.status(404).json({ error: 'Không tìm thấy đợt tập xe' });
    }

    const now = new Date();
    const openTime = session.registrationStartTime;
    const closeTime = session.registrationEndTime;

    // Bỏ qua kiểm tra thời gian nếu là hành động của Admin/Manager phân bổ xe
    if (!isAdminAction) {
      if (openTime && now < openTime) {
        return res.status(400).json({ error: 'Chưa đến thời gian mở đăng ký' });
      }
      if (closeTime && now > closeTime) {
        return res.status(400).json({ error: 'Đã hết thời gian đăng ký' });
      }
    }

    // 2. Kiểm tra giới hạn: Mỗi tài khoản chỉ được đăng ký tối đa 1 xe trên cùng 1 ca tập
    const startOfDay = new Date(session.date);
    startOfDay.setHours(0, 0, 0, 0);
    const endOfDay = new Date(session.date);
    endOfDay.setHours(23, 59, 59, 999);

    const existingRegistration = await prisma.trainingRegistration.findFirst({
      where: {
        userId: Number(userId),
        OR: [
          { trainingSessionId: Number(trainingSessionId) },
          {
            trainingSession: {
              trainingShiftId: session.trainingShiftId,
              date: {
                gte: startOfDay,
                lte: endOfDay
              }
            }
          }
        ]
      }
    });

    if (existingRegistration) {
      const msg = isAdminAction
        ? 'Tài khoản này đã đăng ký xe trong ca tập này rồi. Mỗi tài khoản chỉ được đăng ký tối đa 1 xe trên cùng 1 ca!'
        : 'Bạn đã đăng ký xe trong ca tập này rồi. Mỗi tài khoản chỉ được đăng ký tối đa 1 xe trên cùng 1 ca!';
      return res.status(400).json({ error: msg });
    }

    // 2.2. Kiểm tra giới hạn: Nếu đợt tập có Ngày thi sát hạch, mỗi tài khoản chỉ được đăng ký tối đa 2 lần cho các đợt có cùng Ngày sát hạch
    if (session.examDate) {
      const startOfExamDay = new Date(session.examDate);
      startOfExamDay.setHours(0, 0, 0, 0);
      const endOfExamDay = new Date(session.examDate);
      endOfExamDay.setHours(23, 59, 59, 999);

      const countSameExamDate = await prisma.trainingRegistration.count({
        where: {
          userId: Number(userId),
          trainingSession: {
            examDate: {
              gte: startOfExamDay,
              lte: endOfExamDay
            }
          }
        }
      });

      if (countSameExamDate >= 2) {
        const formattedExamDate = new Date(session.examDate).toLocaleDateString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' });
        const msg = isAdminAction
          ? `Tài khoản này đã đăng ký đủ 2 lần cho các đợt tập có cùng Ngày thi sát hạch (${formattedExamDate}). Tối đa chỉ được 2 lần!`
          : `Bạn đã đăng ký tối đa 2 lần cho các đợt tập có cùng Ngày thi sát hạch (${formattedExamDate})!`;
        return res.status(400).json({ error: msg });
      }
    }

    // 3. Kiểm tra xem xe này có trong danh sách xe của session không
    const vehiclesArr = session.vehicles.split(',').map((v: string) => v.trim()).filter((v: string) => v);
    if (!vehiclesArr.includes(vehicle)) {
      return res.status(400).json({ error: 'Xe này không thuộc đợt tập' });
    }

    // 3. Đăng ký xe
    const registration = await prisma.trainingRegistration.create({
      data: {
        trainingSessionId: Number(trainingSessionId),
        userId: Number(userId),
        vehicle
      }
    });

    res.json({ success: true, registration });
  } catch (error: any) { 
    if (error.code === 'P2002') {
      return res.status(400).json({ error: 'Xe này đã có người đăng ký, vui lòng chọn xe khác!' });
    }
    console.error(error);
    res.status(500).json({ error: 'Lỗi server' }); 
  }
});

// Hủy đăng ký xe
router.delete('/:id', async (req, res) => {
  const id = Number(req.params.id);
  const { userId } = req.body; // Gửi kèm userId để check quyền
  try {
    const reg = await prisma.trainingRegistration.findUnique({ where: { id } });
    if (!reg) return res.status(404).json({ error: 'Không tìm thấy đăng ký' });
    
    // Check role, chỉ cho phép hủy nếu là của mình hoặc Admin/Manager
    const requestUser = await prisma.user.findUnique({ where: { id: Number(userId) } });
    const isAdmin = requestUser?.role === 'ADMIN' || requestUser?.username === 'quantri' || requestUser?.email === 'nguyenluyen@nsg.edu.vn';
    
    if (reg.userId !== Number(userId) && !isAdmin) {
      return res.status(403).json({ error: 'Không có quyền hủy' });
    }

    // Kiểm tra giới hạn 10 phút sau khi đăng ký (chỉ áp dụng cho người dùng thông thường, admin vẫn có thể hủy)
    if (!isAdmin) {
      const diffMinutes = (Date.now() - new Date(reg.createdAt).getTime()) / (1000 * 60);
      if (diffMinutes > 10) {
        return res.status(400).json({ error: 'Đã quá 10 phút kể từ thời điểm đăng ký, không thể hủy xe!' });
      }
    }
    
    await prisma.trainingRegistration.delete({ where: { id } });
    res.json({ success: true });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Lỗi server' });
  }
});

// Lấy danh sách đăng ký của user hiện tại
router.get('/my-registrations', async (req, res) => {
  const { userId } = req.query;
  const parsedUserId = Number(userId);

  if (!userId || isNaN(parsedUserId)) {
    return res.json([]);
  }

  try {
    const regs = await prisma.trainingRegistration.findMany({
      where: { userId: parsedUserId },
      include: {
        trainingSession: {
          include: {
            trainingGround: true,
            trainingShift: true
          }
        }
      },
      orderBy: { createdAt: 'desc' }
    });
    res.json(regs);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Lỗi server' });
  }
});


// Sửa đăng ký xe (dành cho Admin)
router.put('/:id', async (req, res) => {
  const id = Number(req.params.id);
  const { userId, vehicle } = req.body;
  try {
    const reg = await prisma.trainingRegistration.findUnique({ where: { id } });
    if (!reg) return res.status(404).json({ error: 'Không tìm thấy đăng ký' });

    const requestUser = await prisma.user.findUnique({ where: { id: Number(userId) } });
    const isAdmin = requestUser?.role === 'ADMIN' || requestUser?.username === 'quantri';
    
    if (!isAdmin) {
      return res.status(403).json({ error: 'Không có quyền sửa' });
    }

    // Check if vehicle is already taken in that session by another user
    const existing = await prisma.trainingRegistration.findFirst({
      where: {
        trainingSessionId: reg.trainingSessionId,
        vehicle,
        id: { not: id }
      }
    });

    if (existing) {
      return res.status(400).json({ error: 'Xe này đã có người đăng ký' });
    }

    const updatedReg = await prisma.trainingRegistration.update({
      where: { id },
      data: { vehicle }
    });

    res.json({ success: true, registration: updatedReg });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Lỗi server' });
  }
});

export default router;
