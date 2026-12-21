import { Router, Request, Response } from 'express';
import { store } from '../db/store.ts';
import { apiAuthMiddleware } from '../services/apiManagementService.ts';
import { triggerWebhooks } from '../services/webhookService.ts';
import { getBangkokNow, formatDateTimeSQL, formatYMD, formatHMS } from '../utils/thai.ts';
import { EventItem } from '../types.ts';

const router = Router();

// GET /api/v1/events
router.get('/events', apiAuthMiddleware('events:read'), (req: Request, res: Response) => {
  store.ensureSynced();
  const data = store.getData();
  const limit = Math.min(100, Math.max(1, parseInt(String(req.query.limit || '50'), 10)));
  const page = Math.max(1, parseInt(String(req.query.page || '1'), 10));
  const categoryId = req.query.category_id ? Number(req.query.category_id) : undefined;
  const search = String(req.query.search || '').trim().toLowerCase();

  let events = (data.events || []).filter((e) => !e.is_deleted);
  if (categoryId) {
    events = events.filter((e) => e.category_id === categoryId);
  }
  if (search) {
    events = events.filter((e) => (e.title || '').toLowerCase().includes(search) || (e.location || '').toLowerCase().includes(search));
  }

  // Sorting
  const sortBy = String(req.query.sort_by || 'date');
  const sortOrder = String(req.query.sort_order || 'asc').toLowerCase() === 'desc' ? -1 : 1;
  events.sort((a, b) => {
    const da = a.date || '';
    const db = b.date || '';
    if (da !== db) return da.localeCompare(db) * sortOrder;
    return (a.time_from || '').localeCompare(b.time_from || '') * sortOrder;
  });

  const total = events.length;
  const totalPages = Math.ceil(total / limit) || 1;
  const paginated = events.slice((page - 1) * limit, page * limit);

  res.json({
    success: true,
    data: paginated,
    pagination: {
      total,
      per_page: limit,
      current_page: page,
      total_pages: totalPages,
    },
  });
});

// GET /api/v1/events/:id
router.get('/events/:id', apiAuthMiddleware('events:read'), (req: Request, res: Response) => {
  store.ensureSynced();
  const id = Number(req.params.id);
  const data = store.getData();
  const ev = (data.events || []).find((e) => Number(e.id) === id && !e.is_deleted);

  if (!ev) {
    res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Event not found' } });
    return;
  }

  res.json({ success: true, data: ev });
});

// POST /api/v1/events
router.post('/events', apiAuthMiddleware('events:write'), async (req: Request, res: Response) => {
  store.ensureSynced();
  const body = req.body as Partial<EventItem>;
  const dateStr = String(body.date || '').trim();
  if (!body.title || !dateStr) {
    res.status(400).json({ success: false, error: { code: 'BAD_REQUEST', message: 'Missing required fields: title and date' } });
    return;
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    res.status(400).json({ success: false, error: { code: 'BAD_REQUEST', message: 'Invalid date format (expected YYYY-MM-DD)' } });
    return;
  }
  const timeRe = /^\d{2}:\d{2}(:\d{2})?$/;
  if (body.time_from !== undefined && String(body.time_from).trim() !== '' && !timeRe.test(String(body.time_from).trim())) {
    res.status(400).json({ success: false, error: { code: 'BAD_REQUEST', message: 'Invalid time_from format (expected HH:MM or HH:MM:SS)' } });
    return;
  }
  if (body.time_to !== undefined && String(body.time_to).trim() !== '' && !timeRe.test(String(body.time_to).trim())) {
    res.status(400).json({ success: false, error: { code: 'BAD_REQUEST', message: 'Invalid time_to format (expected HH:MM or HH:MM:SS)' } });
    return;
  }

  const data = store.getData();
  const maxExistingId = (data.events || []).reduce((m, e) => Math.max(m, Number(e.id) || 0), 0);
  const newId = Math.max(Number(data.nextIds?.events || 1), maxExistingId + 1);
  if (data.nextIds) data.nextIds.events = newId + 1;
  const nowStr = formatDateTimeSQL(getBangkokNow());

  const newEvent = {
    id: newId,
    title: String(body.title).trim(),
    date: dateStr,
    time_from: body.time_from || '09:00:00',
    time_to: body.time_to || '12:00:00',
    location: body.location || '',
    department: body.department || '',
    chairman: body.chairman || '',
    Dress: body.Dress || '',
    status: body.status || 'ปกติ',
    category_id: body.category_id ? Number(body.category_id) : 1,
    description: body.description || '',
    created_at: nowStr,
    updated: nowStr,
    created_by: 'API Client',
    is_deleted: 0,
  } as unknown as EventItem;

  await store.syncEventWrite(newEvent, true);

  await triggerWebhooks('event.created', { event: newEvent });

  res.status(201).json({ success: true, data: newEvent });
});

// PUT /api/v1/events/:id
router.put('/events/:id', apiAuthMiddleware('events:write'), async (req: Request, res: Response) => {
  store.ensureSynced();
  const id = Number(req.params.id);
  const data = store.getData();
  const ev = (data.events || []).find((e) => Number(e.id) === id && !e.is_deleted);

  if (!ev) {
    res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Event not found' } });
    return;
  }

  const body = req.body as Partial<EventItem>;
  const timeRe = /^\d{2}:\d{2}(:\d{2})?$/;
  if (body.date !== undefined) {
    const d = String(body.date).trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) {
      res.status(400).json({ success: false, error: { code: 'BAD_REQUEST', message: 'Invalid date format (expected YYYY-MM-DD)' } });
      return;
    }
    ev.date = d;
  }
  if (body.time_from !== undefined) {
    const tf = String(body.time_from).trim();
    if (tf && !timeRe.test(tf)) {
      res.status(400).json({ success: false, error: { code: 'BAD_REQUEST', message: 'Invalid time_from format (expected HH:MM or HH:MM:SS)' } });
      return;
    }
    ev.time_from = tf;
  }
  if (body.time_to !== undefined) {
    const tt = String(body.time_to).trim();
    if (tt && !timeRe.test(tt)) {
      res.status(400).json({ success: false, error: { code: 'BAD_REQUEST', message: 'Invalid time_to format (expected HH:MM or HH:MM:SS)' } });
      return;
    }
    ev.time_to = tt;
  }
  if (body.title !== undefined) ev.title = String(body.title);
  if (body.location !== undefined) ev.location = String(body.location);
  if (body.department !== undefined) ev.department = String(body.department);
  if (body.chairman !== undefined) ev.chairman = String(body.chairman);
  if (body.Dress !== undefined) ev.Dress = String(body.Dress);
  if (body.status !== undefined) ev.status = body.status as any;
  if (body.category_id !== undefined) ev.category_id = Number(body.category_id);
  if (body.description !== undefined) ev.description = String(body.description);

  ev.updated = formatDateTimeSQL(getBangkokNow());

  await store.syncEventWrite(ev, true);

  await triggerWebhooks('event.updated', { event: ev });

  res.json({ success: true, data: ev });
});

// DELETE /api/v1/events/:id
router.delete('/events/:id', apiAuthMiddleware('events:write'), async (req: Request, res: Response) => {
  store.ensureSynced();
  const id = Number(req.params.id);
  const data = store.getData();
  const ev = (data.events || []).find((e) => Number(e.id) === id && !e.is_deleted);

  if (!ev) {
    res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Event not found' } });
    return;
  }

  await store.syncEventTrash(id, ev.title, 'API Client');

  await triggerWebhooks('event.deleted', { event_id: id, title: ev.title });

  res.json({ success: true, message: 'Event deleted successfully' });
});

// GET /api/v1/departments
router.get('/departments', apiAuthMiddleware('departments:read'), (_req: Request, res: Response) => {
  store.ensureSynced();
  const data = store.getData();
  res.json({ success: true, data: data.department_options || [] });
});

// GET /api/v1/users
router.get('/users', apiAuthMiddleware('users:read'), (_req: Request, res: Response) => {
  store.ensureSynced();
  const data = store.getData();
  const users = (data.users || []).map((u) => ({
    id: u.id,
    username: u.username,
    first_name: u.first_name,
    last_name: u.last_name,
    email: u.email,
    role: u.role,
    department: u.department,
  }));
  res.json({ success: true, data: users });
});

// GET /api/v1/statistics
router.get('/statistics', apiAuthMiddleware('stats:read'), (_req: Request, res: Response) => {
  store.ensureSynced();
  const data = store.getData();
  const now = getBangkokNow();
  const today = formatYMD(now);

  const activeEvents = (data.events || []).filter((e) => !e.is_deleted);
  const todayEvents = activeEvents.filter((e) => (e.date || '') === today);
  const upcomingEvents = activeEvents.filter((e) => (e.date || '') > today);

  res.json({
    success: true,
    data: {
      total_active_events: activeEvents.length,
      today_events_count: todayEvents.length,
      upcoming_events_count: upcomingEvents.length,
      departments_count: (data.department_options || []).length,
      categories_count: (data.event_categories || []).length,
      users_count: (data.users || []).length,
      system_version: store.getLatestVersion(),
    },
  });
});

export default router;
