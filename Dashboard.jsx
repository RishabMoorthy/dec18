import React, { useState, useEffect, useRef, useMemo } from 'react';
import SidebarLayout from '../components/SidebarLayout';
import '../styles/Dashboard.css';
import { ToastContainer, toast } from 'react-toastify';
import 'react-toastify/dist/ReactToastify.css';
import { Link } from 'react-router-dom';
import { getCurrentUsername, getCurrentUserRole } from '../utils/tokenUtils';
import { ENV } from '../utils/envConfig';
import { rolePermissions } from '../utils/rolePermissions';
import CONFIG from '../utils/URLConfig';
import { FaStop, FaPlay, FaUndo } from 'react-icons/fa';
import { MdDelete } from 'react-icons/md';
import { IoIosCloudDownload } from 'react-icons/io';
import Select, { components } from 'react-select';
import { GrRevert } from 'react-icons/gr';
import { fetchWithAuth } from '../utils/apiClient';

const Dashboard = () => {
  const [formData, setFormData] = useState({ file: null });
  const [services, setServices] = useState([]);
  const [message, setMessage] = useState('');
  const [messageType, setMessageType] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [sortConfig, setSortConfig] = useState({ key: '', direction: '' });
  const [showModal, setShowModal] = useState(false);
  const [modalContent, setModalContent] = useState({});
  const [currentPage, setCurrentPage] = useState(1);
  const [assignedServices, setAssignedServices] = useState([]);
  const fileInputRef = useRef(null);
  const [servicesPerPage, setServicesPerPage] = useState(15);
  const [statusFilter, setStatusFilter] = useState('All');
  const [selectedGroup, setSelectedGroup] = useState('All Groups');
  const [selectedTag, setSelectedTag] = useState('All Tags');
  const [remark, setRemark] = useState('');
  const [remarkError, setRemarkError] = useState(false);
  const [catalogCheck, setCatalogCheck] = useState({
    checked: false,
    exists: null,
    serviceName: '',
    port: '',
    addToCatalog: false,
  });
  const [catalogForm, setCatalogForm] = useState({
    backendApplication: '',
    group: '',
    envType: '',
    backendType: '',
  });
  const [catalogErrors, setCatalogErrors] = useState({
    group: false,
  });
  const [showCatalogForm, setShowCatalogForm] = useState(false);
  const [parseError, setParseError] = useState('');

  const role = getCurrentUserRole();
  const permissions = rolePermissions[role] || {};
  const CHECK_URL = `${CONFIG.API_BASE}/masterCatalog/check`;

  const columnStyles = {
    serviceName: { width: '300px' },
    port: { width: '100px', textAlign: 'center' },
    status: { width: '120px', textAlign: 'center' },
    count: { width: '120px', textAlign: 'center' },
    user: { width: '160px' },
    lastupdated: { width: '180px' },
    uptime: { width: '140px', textAlign: 'center' },
    actions: { width: '160px', textAlign: 'center' },
    cellCommon: { whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }
  };

  useEffect(() => {
    fetchServices();
    const interval = setInterval(() => {
      fetchServices();
    }, 1000);
    if (role === 'ApplicationUser') {
      fetchAssignedServices();
    }
    return () => clearInterval(interval);
  }, []);

  useEffect(() => {
    setSelectedTag('All Tags');
  }, [selectedGroup]);

  const fetchAssignedServices = async () => {
    try {
      const username = getCurrentUsername();
      const res = await fetchWithAuth(`${CONFIG.API_BASE}/getAssignedServices`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ USERNAME: username, environment: 'ENV' })
      });
      const data = await res.json();
      setAssignedServices(data.assignedService);
    } catch (error) {
      toast.error('Error fetching assigned services');
    }
  };

  const fetchServices = async () => {
    try {
      const res = await fetchWithAuth(`${CONFIG.BACKEND_API}/getServicesList`);
      if (res.status === 200) {
        const data = await res.json();
        setServices(data.servicesList);
      } else {
        setMessage('There is a issue fetching services');
        setMessageType('error');
      }
    } catch (err) {
      setMessage('There is a issue fetching services');
      setMessageType('error');
    }
  };

  const logAuditAction = async (serviceName, action, remarkText = '-') => {
    const username = getCurrentUsername();
    try {
      await fetchWithAuth(`${CONFIG.API_BASE}/logAudit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username,
          serviceName,
          action,
          environment: ENV,
          remark: ['DEPLOY', 'RE-DEPLOY'].includes(action) ? remarkText : '-'
        })
      });
    } catch (error) { }
  };

  const revertService = async (serviceName) => {
    const service = services.find(s => String(s.serviceName) === String(serviceName));
    if (!service) return;
    setModalContent({
      message: 'Are you sure you want to revert this service to its previous version?',
      maxWidth: '500px',
      onConfirm: async () => {
        try {
          const response = await fetchWithAuth(`${CONFIG.BACKEND_API}/revert`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ serviceName })
          });
          const data = await response.json();
          const msg = data.message?.toLowerCase().trim();
          if (response.ok && msg === 'reverted successfully') {
            toast.success('Service Reverted Successfully!');
            fetchServices();
          } else if (msg === 'no older version found') {
            toast.info('No older version found');
          } else {
            toast.error(data.message || 'Failed to revert service.');
          }
        } catch (error) {
          toast.error('Error occurred while reverting service.');
        }
        setShowModal(false);
      },
      onCancel: () => setShowModal(false)
    });
    setShowModal(true);
  };

  // Reads the service name and port from a .vs file:
  //   name -> name attribute of the root <vs:stubVirtualService>
  //   port -> port attribute of <vs:RestService>, <vs:SOAPService> or <vs:TCPService>
  //           (TCP falls back to the tcpMockService.port property)
  const SERVICE_TAGS = ['RestService', 'SOAPService', 'TCPService'];
  const parseXmlForService = async (file) => {
    const text = await file.text();
    const xml = new DOMParser().parseFromString(text, 'application/xml');
    if (xml.getElementsByTagName('parsererror').length) {
      throw new Error('The content is not valid XML');
    }
    const root = xml.documentElement;
    if (!root || root.localName !== 'stubVirtualService') {
      throw new Error(`Root element must be stubVirtualService (found ${root?.localName || 'none'})`);
    }
    const serviceName = String(root.getAttribute('name') || '').trim();
    if (!serviceName) {
      throw new Error('Service name missing: the stubVirtualService element has no name attribute');
    }
    const byLocalName = (parent, name) =>
      Array.from(parent.getElementsByTagNameNS('*', name));
    const service = SERVICE_TAGS
      .map(tag => Array.from(root.children).find(el => el.localName === tag) || byLocalName(root, tag)[0])
      .find(Boolean);
    if (!service) {
      throw new Error('No RestService, SOAPService or TCPService section found');
    }
    let port = String(service.getAttribute('port') || '').trim();
    if (!port && service.localName === 'TCPService') {
      const key = byLocalName(root, 'Key').find(el => String(el.textContent || '').trim() === 'tcpMockService.port');
      const value = key && Array.from(key.parentElement.children).find(el => el.localName === 'Value');
      port = String(value?.textContent || '').trim();
    }
    const portNum = Number(port);
    if (!/^\d+$/.test(port) || portNum < 1 || portNum > 65535) {
      throw new Error(`Port missing or invalid on ${service.localName}`);
    }
    return { serviceName, port: String(portNum) };
  };

  const checkMasterCatalog = async (serviceName, port) => {
    const res = await fetchWithAuth(CHECK_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ serviceName, port, environment: ENV })
    });
    if (!res.ok) throw new Error('Catalog check failed');
    return res.json();
  };

  const handleChange = async (e) => {
    const file = e.target.files[0];
    setCatalogCheck({ checked: false, exists: null, serviceName: '', port: '', addToCatalog: false });
    setCatalogForm({ backendApplication: '', group: '', envType: '', backendType: '' });
    setCatalogErrors({ group: false });
    setShowCatalogForm(false);
    setParseError('');
    // The StubServer deploys .vs virtual service files only
    if (file && !file.name.toLowerCase().endsWith('.vs')) {
      setMessage('Only .vs files are allowed');
      setMessageType('error');
      if (fileInputRef.current) fileInputRef.current.value = '';
      setFormData({ file: null });
      return;
    }
    if (!file) {
      setFormData({ file: null });
      return;
    }
    setFormData({ file });
    setMessage('');
    setMessageType('');
    let parsed;
    try {
      parsed = await parseXmlForService(file);
    } catch (err) {
      const reason = err?.message || 'Failed to read the .vs file';
      setParseError(reason);
      setMessage(`Invalid or unsupported .vs file: ${reason}`);
      setMessageType('error');
      return;
    }
    try {
      const { serviceName, port } = parsed;
      const check = await checkMasterCatalog(serviceName, Number(port));
      setCatalogForm(prev => ({
        ...prev,
        envType: 'Functional',
        backendType: 'Internal',
      }));
      setCatalogCheck({
        checked: true,
        exists: !!check.exists,
        serviceName,
        port: String(port),
        addToCatalog: false,
      });
      setShowCatalogForm(false);
    } catch (err) {
      // The file is fine here; only the master catalog lookup failed.
      // Deploy stays blocked, as before, until the check succeeds.
      setParseError('Master catalog check failed');
      setMessage(`Could not check the master catalog: ${err?.message || 'request failed'}. Check that the backend is running and you are logged in.`);
      setMessageType('error');
    }
  };

  const validate = () => {
    let isValid = true;
    if (!formData.file) {
      setMessage('Service file (.vs) is required');
      setMessageType('error');
      isValid = false;
    }
    if (!remark.trim()) {
      setRemarkError(true);
      setMessage('Remark is required');
      setMessageType('error');
      isValid = false;
    }
    if (catalogCheck.checked && catalogCheck.exists === false && catalogCheck.addToCatalog) {
      const { group } = catalogForm;
      if (!group?.trim()) {
        setCatalogErrors({ group: true });
        isValid = false;
      }
    }
    if (parseError) {
      toast.error('Please fix the .vs file issues before deploying.');
      isValid = false;
    }
    return isValid;
  };

  const clearForm = () => {
    setFormData({ file: null });
    setRemark('');
    setRemarkError(false);
    setCatalogCheck({ checked: false, exists: null, serviceName: '', port: '', addToCatalog: false });
    setCatalogForm({ backendApplication: '', group: '', envType: '', backendType: '' });
    setCatalogErrors({ group: false });
    setShowCatalogForm(false);
    setParseError('');
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const showMessage = (msg, type, duration = 5000) => {
    setMessage(msg);
    setMessageType(type);
    setTimeout(() => {
      setMessage('');
      setMessageType('');
    }, duration);
  };

  const handleCatalogSave = (e) => {
    e.preventDefault();
    const { group } = catalogForm;
    const nextErrors = { group: !group?.trim() };
    setCatalogErrors(nextErrors);
    if (nextErrors.group) return;
    setShowCatalogForm(false);
  };

  const handleCatalogCancel = () => {
    if (fileInputRef.current) fileInputRef.current.value = '';
    setFormData({ file: null });
    setCatalogForm({ backendApplication: '', group: '', envType: 'Functional', backendType: 'Internal' });
    setCatalogErrors({ group: false });
    setCatalogCheck({ checked: false, exists: null, serviceName: '', port: '', addToCatalog: false });
    setShowCatalogForm(false);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!validate()) return;
    const currentUsername = getCurrentUsername();
    const formatName = (name) => {
      if (!name) return 'Guest';
      return name.charAt(0).toUpperCase() + name.slice(1).toLowerCase();
    };
    const username = formatName(currentUsername);
    const storeFlag = (catalogCheck.exists === false && catalogCheck.addToCatalog);
    const formPayload = new FormData();
    formPayload.append('file', formData.file);
    formPayload.append('storetoMasterCatalog', String(storeFlag));
    if (storeFlag) {
      if (catalogForm.backendApplication) formPayload.append('backendApplication', catalogForm.backendApplication);
      if (catalogForm.group) formPayload.append('group', catalogForm.group);
      if (catalogForm.envType) formPayload.append('envType', catalogForm.envType);
      if (catalogForm.backendType) formPayload.append('backendType', catalogForm.backendType);
    }
    try {
      const response = await fetchWithAuth(`${CONFIG.BACKEND_API}/deploy?user=${username}`, {
        method: 'POST',
        body: formPayload
      });
      const result = await response.json();
      const msg = String(result.message || '').toLowerCase().trim();
      if (msg === 'service deployed successfully') {
        showMessage('Virtual Service Deployed Successfully!', 'success');
        await logAuditAction(result.serviceName, 'DEPLOY', remark);
        fetchServices();
      } else if (msg === 'service is already running') {
        setModalContent({
          message: `<strong>${result.serviceName}</strong> already running on the server. Do you want to update the existing virtual service?`,
          maxWidth: '630px',
          onConfirm: async () => {
            const redeployUrl = `${CONFIG.BACKEND_API}/deploy?user=${username}&isRedeploy=true`;
            const redeployPayload = new FormData();
            redeployPayload.append('file', formData.file);
            redeployPayload.append('storetoMasterCatalog', 'false');
            if (catalogForm.backendApplication) redeployPayload.append('backendApplication', catalogForm.backendApplication);
            if (catalogForm.group) redeployPayload.append('group', catalogForm.group);
            try {
              const redeployResponse = await fetchWithAuth(redeployUrl, {
                method: 'POST',
                body: redeployPayload
              });
              const redeployText = await redeployResponse.text();
              if (redeployText.toLowerCase().includes('service deployed successfully')) {
                setShowModal(false);
                showMessage('Virtual Service Redeployed Successfully!', 'success');
                await logAuditAction(result.serviceName, 'RE-DEPLOY', remark);
                fetchServices();
              } else {
                setShowModal(false);
                showMessage(`${result.message}`, 'error', 60000);
              }
            } catch (err) {
              setShowModal(false);
              showMessage('Error During Redeployment.', 'error');
            }
            setShowModal(false);
          },
          onCancel: () => {
            setShowModal(false);
          }
        });
        setShowModal(true);
      } else {
        showMessage(`${result.message}`, 'error', 60000);
      }
    } catch (err) {
      showMessage('There is an issue deploying the virtual service.', 'error');
    }
    clearForm();
  };

  const toggleStatus = async (serviceName, currentStatus) => {
    const service = services.find(s => String(s.serviceName) === String(serviceName));
    if (!service) return;
    const action = currentStatus === 'Running' ? 'stop' : 'start';
    const endpoint = `${CONFIG.BACKEND_API}/${action}`;
    try {
      const response = await fetchWithAuth(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ serviceName: service.serviceName })
      });
      const text = await response.text();
      if (action === 'stop' && text.includes('Service Stopped')) {
        toast.info('Virtual Service Stopped!');
        await logAuditAction(serviceName, 'STOP');
        fetchServices();
      } else if (action === 'start' && text.includes('Service Started')) {
        toast.success('Virtual Service Started!');
        await logAuditAction(serviceName, 'START');
        fetchServices();
      } else {
        toast.error(`Failed to ${action} the service.`);
      }
    } catch (error) {
      toast.error(`Error trying to ${action} service.`);
    }
  };

  const deleteService = async (serviceName) => {
    const service = services.find(s => String(s.serviceName) === String(serviceName));
    if (!service) return;
    const endpoint = `${CONFIG.BACKEND_API}/delete`;
    setModalContent({
      message: 'Are you sure you want to delete this service?',
      maxWidth: '500px',
      onConfirm: async () => {
        try {
          const res = await fetchWithAuth(endpoint, {
            method: 'DELETE',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ serviceName: service.serviceName })
          });
          const data = await res.json();
          const msg = data.message.toLowerCase().trim();
          if (res.ok && msg === 'service deleted successfully.') {
            toast.success('Virtual Service Deleted!');
            await logAuditAction(serviceName, 'DELETE');
            fetchServices();
          } else if (msg === "service doesn't exists.") {
            toast.error("Service Doesn't exist");
          } else {
            toast.error('Failed to Delete Service');
          }
        } catch (err) {
          toast.error('Error Deleting Service');
        }
        setShowModal(false);
      },
      onCancel: () => setShowModal(false)
    });
    setShowModal(true);
  };

  const requestSort = (key) => {
    if (sortConfig.key === key) {
      if (sortConfig.direction === 'ascending') {
        setSortConfig({ key, direction: 'descending' });
      } else if (sortConfig.direction === 'descending') {
        setSortConfig({ key: '', direction: '' });
      } else {
        setSortConfig({ key, direction: 'ascending' });
      }
    } else {
      setSortConfig({ key, direction: 'ascending' });
    }
  };

  const getUpTime = (upAndRunning, status) => {
    if (status?.toLowerCase() === 'stopped') {
      return '-';
    }

    const [datePart, timePart, meridian] = upAndRunning.split(' ');
    const [month, day, year] = datePart.split('/');
    const [hourStr, minuteStr, secondStr] = timePart.split(':');

    let hour = parseInt(hourStr, 10);
    const minute = parseInt(minuteStr, 10);
    const second = parseInt(secondStr, 10);

    if (meridian === 'PM' && hour !== 12) hour += 12;
    if (meridian === 'AM' && hour === 12) hour = 0;

    const utcStart = new Date(
      Date.UTC(
        year,
        month - 1,
        day,
        hour,
        minute,
        second
      )
    );

    const nowUtc = new Date();
    const diffMs = nowUtc.getTime() - utcStart.getTime();

    const totalSeconds = Math.floor(diffMs / 1000);
    const secondsDiff = totalSeconds % 60;
    const totalMinutes = Math.floor(totalSeconds / 60);
    const minutesDiff = totalMinutes % 60;
    const totalHours = Math.floor(totalMinutes / 60);
    const hoursDiff = totalHours % 24;
    const days = Math.floor(totalHours / 24);

    const pad = (num) => String(num).padStart(2, '0');
    const timeStr = `${pad(hoursDiff)}:${pad(minutesDiff)}:${pad(secondsDiff)}`;

    if (days > 0) {
      const dayLabel = days === 1 ? 'day' : 'days';
      return `${days} ${dayLabel} ${timeStr}`;
    }

    return timeStr;
  };

  const getUpTimeSeconds = (upAndRunning, status) => {
    if (status?.toLowerCase() === 'stopped' || !upAndRunning) return -1;

    const [datePart, timePart, meridian] = (upAndRunning || '').split(' ');
    const [month, day, year] = (datePart || '').split('/').map(n => parseInt(n, 10));
    const [hourStr, minuteStr, secondStr] = (timePart || '').split(':');

    let hour = parseInt(hourStr || '0', 10);
    const minute = parseInt(minuteStr || '0', 10);
    const second = parseInt(secondStr || '0', 10);

    if (meridian === 'PM' && hour !== 12) hour += 12;
    if (meridian === 'AM' && hour === 12) hour = 0;

    const utcStart = new Date(
      Date.UTC(
        year,
        (month || 1) - 1,
        day || 1,
        hour,
        minute,
        second
      )
    );

    const nowUtc = new Date();
    const diffMs = nowUtc.getTime() - utcStart.getTime();

    return Math.max(0, Math.floor(diffMs / 1000));
  };

  /** =======================
   *  FIX: Proper date sorting
   *  Parses "MM/DD/YYYY HH:MM:SS AM/PM" to a timestamp (ms since epoch)
   *  ======================= */
  const parseLastUpdated = (str) => {
    if (!str || typeof str !== 'string') return 0;

    // Expect "MM/DD/YYYY HH:MM:SS AM/PM"
    // Safe split with fallbacks
    const parts = str.trim().split(' ');
    if (parts.length < 3) return 0;

    const [datePart, timePart, meridianRaw] = parts;
    if (!datePart || !timePart || !meridianRaw) return 0;

    const [mm, dd, yyyy] = datePart.split('/').map(n => parseInt(n, 10));
    if (!mm || !dd || !yyyy) return 0;

    const [hhStr, minStr, secStr] = timePart.split(':');
    let hh = parseInt(hhStr, 10);
    const mi = parseInt(minStr, 10);
    const ss = parseInt(secStr, 10);
    if (Number.isNaN(hh) || Number.isNaN(mi) || Number.isNaN(ss)) return 0;

    const meridian = meridianRaw.toUpperCase();

    // Convert 12-hour -> 24-hour
    if (meridian === 'PM' && hh !== 12) hh += 12;
    if (meridian === 'AM' && hh === 12) hh = 0;

    // Local timestamp (consistent with normal display)
    // If you need strict UTC, use Date.UTC(...)
    const d = new Date(yyyy, mm - 1, dd, hh, mi, ss);
    const t = d.getTime();

    // Guard against Invalid Date
    return Number.isFinite(t) ? t : 0;
  };

  const getComparable = (item, key) => {
    switch (key) {
      case 'port':
      case 'count':
        return Number(item[key] ?? 0);
      case 'uptime':
        return getUpTimeSeconds(item.upAndRunning, item.status);
      case 'lastupdated':
        return parseLastUpdated(item.lastupdated);
      default:
        return String(item[key] ?? '').toLowerCase();
    }
  };

  const sortedServices = [...services].sort((a, b) => {
    if (!sortConfig.key) return 0;
    const aVal = getComparable(a, sortConfig.key);
    const bVal = getComparable(b, sortConfig.key);
    if (aVal < bVal) return sortConfig.direction === 'ascending' ? -1 : 1;
    if (aVal > bVal) return sortConfig.direction === 'ascending' ? 1 : -1;
    return 0;
  });

  const filteredServices = sortedServices.filter(service => {
    const matchesSearch = (service.serviceName?.toLowerCase().includes(searchTerm.toLowerCase())) ||
      String(service.port ?? '').includes(searchTerm);
    const matchesStatus = statusFilter === 'All' || service.status === statusFilter;
    const matchesGroup = selectedGroup === 'All Groups' || String(service.group ?? '').trim() === selectedGroup;
    const matchesTag = selectedTag === 'All Tags' ||
      (Array.isArray(service.tags) && service.tags.map(t => String(t).trim()).includes(selectedTag));
    return matchesSearch && matchesStatus && matchesGroup && matchesTag;
  });

  let reorderedServices = filteredServices;
  if (role === 'ApplicationUser') {
    const assignedSet = new Set(assignedServices);
    const assigned = filteredServices.filter(service => assignedSet.has(service.serviceName));
    const unassigned = filteredServices.filter(service => !assignedSet.has(service.serviceName));
    reorderedServices = [...assigned, ...unassigned];
  }

  const downloadXML = async (serviceName, port) => {
    try {
      const response = await fetchWithAuth(`${CONFIG.BACKEND_API}/getServiceXml?serviceName=${encodeURIComponent(serviceName)}`, {
        method: 'GET',
        headers: { 'Content-Type': 'application/json' }
      });
      if (!response.ok) throw new Error('Failed to fetch the .vs file content');
      const data = await response.json();
      const xmlContent = data.xmlContent;
      const blob = new Blob([xmlContent], { type: 'application/xml' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${serviceName}.vs`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (error) {
      toast.error('Failed to download the .vs file');
    }
  };

  const indexOfLastService = currentPage * servicesPerPage;
  const indexOfFirstService = indexOfLastService - servicesPerPage;
  const currentServices = reorderedServices.slice(indexOfFirstService, indexOfLastService);
  const paginate = (pageNumber) => setCurrentPage(pageNumber);

  const getVisiblePages = () => {
    const totalPages = Math.ceil(filteredServices.length / servicesPerPage);
    const pages = [];
    if (totalPages <= 7) {
      for (let i = 1; i <= totalPages; i++) pages.push(i);
    } else {
      pages.push(1);
      if (currentPage > 3) pages.push('...');
      const start = Math.max(2, currentPage - 1);
      const end = Math.min(totalPages - 1, currentPage + 1);
      for (let i = start; i <= end; i++) pages.push(i);
      if (currentPage < totalPages - 2) pages.push('...');
      pages.push(totalPages);
    }
    return pages;
  };

  const availableGroups = useMemo(() => {
    const groups = [...new Set((services || []).map(s => s.group).filter(g => !!g && String(g).trim() !== ''))];
    return ['All Groups', ...groups];
  }, [services]);

  const availableTags = useMemo(() => {
    let filtered = services || [];
    if (selectedGroup !== 'All Groups') {
      filtered = filtered.filter(s => String(s.group ?? '').trim() === selectedGroup);
    }
    const allTags = filtered.flatMap(s => Array.isArray(s.tags) ? s.tags.map(t => String(t).trim()) : []);
    const uniqueTags = [...new Set(allTags.filter(Boolean))];
    return ['All Tags', ...uniqueTags];
  }, [services, selectedGroup]);

  const groupOptions = availableGroups.map(group => ({ value: group, label: group }));
  const tagOptions = availableTags.map(tag => ({ value: tag, label: tag }));

  const getSelectStyles = (width, maxHeight, error = false, overrides = {}) => ({
    control: (p) => ({
      ...p,
      padding: overrides.padding ?? '8px 12px',
      border: `1px solid ${error ? 'red' : '#ccc'}`,
      borderRadius: overrides.borderRadius ?? '8px',
      fontSize: '1rem',
      width,
      marginLeft: overrides.marginLeft ?? '10px',
      boxShadow: 'none'
    }),
    menu: (p) => ({ ...p, maxHeight, overflowY: 'auto', zIndex: 9999 }),
    menuList: (p) => ({ ...p, maxHeight: `${maxHeight}px`, padding: 0, overflowY: 'auto', scrollbarWidth: 'thin' }),
    option: (p, state) => ({
      ...p,
      backgroundColor: state.isSelected ? '#ffd700' : state.isFocused ? '#fff176' : 'white',
      color: 'black'
    }),
    menuPortal: (base) => ({ ...base, zIndex: 9999 })
  });

  const sortArrow = (key) => {
    if (sortConfig.key !== key) return '';
    if (sortConfig.direction === 'ascending') return '▲';
    if (sortConfig.direction === 'descending') return '▼';
    return '';
  };

  const envOptions = [
    { value: 'Functional', label: 'Functional' },
    { value: 'Performance', label: 'Performance' },
    { value: 'Both', label: 'Both' },
  ];

  const backendTypeOptions = [
    { value: 'Internal', label: 'Internal' },
    { value: 'External', label: 'External' }
  ];

  const backendAppLabel = (() => {
    const name = catalogCheck.serviceName || '';
    const keyMatch = /(_apn_|_apollo_)/i.test(name);
    return keyMatch ? 'Payment Partner' : 'Backend Application';
  })();

  return (
    <SidebarLayout>
      <h2>StubServer - Dashboard</h2>
      <br />
      <div className="kpi-container">
        <div className="kpi-card"><h3 className="deployed">{services.length}</h3><p>Total Deployed</p></div>
        <div className="kpi-card"><h3 className="running">{services.filter(s => s.status === 'Running').length}</h3><p>Total Running</p></div>
        <div className="kpi-card"><h3 className="stopped">{services.filter(s => s.status === 'Stopped').length}</h3><p>Total Stopped</p></div>
      </div>

      {permissions.canDeploy && (
        <div className="host-button-container">
          <button className="toggle-form-btn" onClick={() => setShowForm(!showForm)}>
            {showForm ? 'Hide' : 'Deploy'}
          </button>
        </div>
      )}

      {showForm && permissions.canDeploy && (
        <div className="dashboard-container">
          <div style={{ display: showCatalogForm ? 'none' : 'block' }}>
            <h2 style={{ fontWeight: 600, fontSize: '1.3rem' }}>Deploy Virtual Service</h2>
            <form className="host-form" onSubmit={handleSubmit}>
              <div className="form-group">
                <label>Upload Virtual Service <span style={{ color: 'red' }}>*</span></label>
                <input
                  type="file"
                  accept=".vs"
                  onChange={handleChange}
                  ref={fileInputRef}
                />
              </div>

              <div className="form-group">
                <label>Remark <span style={{ color: 'red' }}>*</span></label>
                <input
                  type="text"
                  value={remark}
                  onChange={(e) => { setRemark(e.target.value); setRemarkError(false); }}
                  style={{
                    border: remarkError ? '2px solid red' : '1px solid #ccc',
                    padding: '8px',
                    borderRadius: '5px',
                    width: '100%'
                  }}
                  placeholder={`Description\nJIRA Ref: SV-XXX\n`}
                  required
                />
              </div>

              {catalogCheck.checked && catalogCheck.exists === false && (
                <div
                  className="form-group"
                  style={{
                    display: 'flex',
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'flex-start',
                    gap: '8px',
                    width: '100%',
                    marginTop: '10px',
                  }}
                >
                  <input
                    id="addToCatalog"
                    type="checkbox"
                    checked={catalogCheck.addToCatalog}
                    onChange={(e) => {
                      const checked = e.target.checked;
                      setCatalogCheck(prev => ({ ...prev, addToCatalog: checked }));
                      setShowCatalogForm(checked);
                    }}
                  />
                  <label htmlFor="addToCatalog" style={{ userSelect: 'none', margin: 0 }}>
                    Add to master catalog
                  </label>
                </div>
              )}

              <button
                type="submit"
                disabled={
                  !formData.file ||
                  !!parseError ||
                  !remark.trim() ||
                  (catalogCheck.checked &&
                    catalogCheck.exists === false &&
                    catalogCheck.addToCatalog &&
                    !catalogForm.group?.trim())
                }
              >
                Deploy
              </button>
            </form>
            {message && <p className={`message ${messageType}`}>{message}</p>}
          </div>

          <div style={{ display: showCatalogForm ? 'block' : 'none' }}>
            <h2 style={{ fontWeight: 600, fontSize: '1.3rem' }}>Details Required</h2>
            <form onSubmit={handleCatalogSave}>
              <div style={{ display: 'flex', gap: 12 }}>
                <div style={{ flex: '3 1 75%' }}>
                  <label>Service Name</label>
                  <input
                    type="text"
                    value={catalogCheck.serviceName || ''}
                    readOnly
                    style={{
                      padding: '8px',
                      borderRadius: '5px',
                      width: '100%',
                      border: '1px solid #ccc',
                      background: '#f7f7f7',
                      cursor: 'not-allowed'
                    }}
                  />
                </div>
                <div style={{ flex: '1 1 25%' }}>
                  <label>Port</label>
                  <input
                    type="text"
                    value={catalogCheck.port || ''}
                    readOnly
                    style={{
                      padding: '8px',
                      borderRadius: '5px',
                      width: '100%',
                      border: '1px solid #ccc',
                      background: '#f7f7f7',
                      cursor: 'not-allowed',
                      textAlign: 'left'
                    }}
                  />
                </div>
              </div>

              <div style={{ display: 'flex', gap: 12, marginTop: 12 }}>
                <div style={{ flex: '1 1 50%' }}>
                  <label>{backendAppLabel} <span style={{ color: 'red' }}>*</span></label>
                  <input
                    type="text"
                    value={catalogForm.backendApplication}
                    onChange={(e) => {
                      setCatalogForm(prev => ({ ...prev, backendApplication: e.target.value }));
                    }}
                    style={{
                      padding: '8px',
                      borderRadius: '5px',
                      width: '100%',
                      border: '1px solid #ccc'
                    }}
                    placeholder={backendAppLabel === 'Payment Partner' ? 'Enter Payment Partner' : 'Enter Backend Application'}
                  />
                </div>

                <div style={{ flex: '1 1 50%' }}>
                  <label>
                    Group <span style={{ color: 'red' }}>*</span>
                  </label>
                  <input
                    type="text"
                    value={catalogForm.group}
                    onChange={(e) => {
                      setCatalogForm(prev => ({ ...prev, group: e.target.value }));
                      setCatalogErrors(prev => ({ ...prev, group: false }));
                    }}
                    style={{
                      padding: '8px',
                      borderRadius: '5px',
                      width: '100%',
                      border: `1px solid ${catalogErrors.group ? 'red' : '#ccc'}`
                    }}
                    placeholder="Enter Group"
                  />
                </div>
              </div>

              <div style={{ display: 'flex', gap: 12, marginTop: 12 }}>
                <div style={{ flex: '1 1 50%' }}>
                  <label>Environment <span style={{ color: 'red' }}>*</span></label>
                  <Select
                    options={envOptions}
                    value={envOptions.find(o => o.value === catalogForm.envType) || envOptions[0]}
                    onChange={(opt) => {
                      setCatalogForm(prev => ({ ...prev, envType: opt?.value || '' }));
                    }}
                    styles={getSelectStyles(
                      '100%',
                      200,
                      false,
                      { padding: '4px 8px', borderRadius: '5px', marginLeft: '0' }
                    )}
                    menuPortalTarget={document.body}
                    menuPosition="fixed"
                  />
                </div>

                <div style={{ flex: '1 1 50%' }}>
                  <label>Backend Type <span style={{ color: 'red' }}>*</span></label>
                  <Select
                    options={backendTypeOptions}
                    value={backendTypeOptions.find(o => o.value === catalogForm.backendType) || backendTypeOptions[0]}
                    onChange={(opt) => {
                      setCatalogForm(prev => ({ ...prev, backendType: opt?.value || '' }));
                    }}
                    styles={getSelectStyles(
                      '100%',
                      200,
                      false,
                      { padding: '4px 8px', borderRadius: '5px', marginLeft: '0' }
                    )}
                    menuPortalTarget={document.body}
                    menuPosition="fixed"
                  />
                </div>
              </div>

              <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
                <button className="toggle-form-btn" type="submit">Save</button>
                <button className="toggle-form-btn" onClick={handleCatalogCancel} type="button">Cancel</button>
              </div>
            </form>
          </div>
        </div>
      )}

      <div className="table-wrapper">
        <div className="search-container">
          <input
            type="text"
            placeholder="Search with name or port"
            value={searchTerm}
            onChange={(e) => { setSearchTerm(e.target.value); setCurrentPage(1); }}
          />
          <Select
            options={[{ value: 'All', label: 'All Status' }, { value: 'Running', label: 'Running' }, { value: 'Stopped', label: 'Stopped' }]}
            value={{ value: statusFilter, label: statusFilter === 'All' ? 'All Status' : statusFilter }}
            onChange={(selected) => { setStatusFilter(selected.value); setCurrentPage(1); }}
            components={{ Input: (props) => <components.Input {...props} isHidden /> }}
            styles={getSelectStyles('160px', 150)}
            menuPortalTarget={document.body}
            menuPosition="fixed"
          />
          <Select
            options={groupOptions}
            value={groupOptions.find(opt => opt.value === selectedGroup)}
            onChange={(selected) => { setSelectedGroup(selected.value); setCurrentPage(1); }}
            components={{ Input: (props) => <components.Input {...props} isHidden /> }}
            styles={getSelectStyles('180px', 200)}
            menuPortalTarget={document.body}
            menuPosition="fixed"
          />
          <Select
            options={tagOptions}
            value={tagOptions.find(opt => opt.value === selectedTag)}
            onChange={(selected) => { setSelectedTag(selected.value); setCurrentPage(1); }}
            components={{ Input: (props) => <components.Input {...props} isHidden /> }}
            styles={getSelectStyles('180px', 200)}
            menuPortalTarget={document.body}
            menuPosition="fixed"
          />

          <button
            className="reset-btn"
            onClick={() => {
              setSearchTerm('');
              setStatusFilter('All');
              setSelectedGroup('All Groups');
              setSelectedTag('All Tags');
              setCurrentPage(1);
              setSortConfig({ key: '', direction: '' });
            }}
            title="Reset Filters"
            style={{ marginLeft: '10px', padding: '6px 10px', cursor: 'pointer', marginTop: '4px' }}
          >
            <FaUndo />
          </button>
        </div>

        <table className="service-table" style={{ tableLayout: 'fixed', width: '100%' }}>
          <thead>
            <tr>
              <th className='sortable' style={columnStyles.serviceName} onClick={() => requestSort('serviceName')}>
                Virtual Service Name {sortArrow('serviceName')}
              </th>
              <th className='sortable' style={columnStyles.port} onClick={() => requestSort('port')}>
                Port {sortArrow('port')}
              </th>
              <th className='sortable' style={columnStyles.status} onClick={() => requestSort('status')}>
                Status {sortArrow('status')}
              </th>
              <th className='sortable' style={columnStyles.count} onClick={() => requestSort('count')}>
                Total Hits {sortArrow('count')}
              </th>
              <th className='sortable' style={columnStyles.user} onClick={() => requestSort('user')}>
                Deployed By {sortArrow('user')}
              </th>
              <th className='sortable' style={columnStyles.lastupdated} onClick={() => requestSort('lastupdated')}>
                Last Updated {sortArrow('lastupdated')}
              </th>
              <th className='sortable' style={columnStyles.uptime} onClick={() => requestSort('uptime')}>
                Up Time {sortArrow('uptime')}
              </th>
              {role !== 'Guest' && <th style={columnStyles.actions}>Actions</th>}
            </tr>
          </thead>
          <tbody>
            {currentServices.length > 0 ? (
              currentServices.map((service) => (
                <tr key={service.serviceName}>
                  <td style={{ ...columnStyles.serviceName, ...columnStyles.cellCommon }}>
                    <Link
                      to={`/stubserver/logs?port=${service.port}&serviceName=${service.serviceName}`}
                      className="service-link"
                      title={service.serviceName}
                    >
                      {service.serviceName}
                    </Link>
                  </td>
                  <td style={{ ...columnStyles.port, ...columnStyles.cellCommon }} title={String(service.port)}>
                    {service.port}
                  </td>
                  <td style={{ ...columnStyles.status, ...columnStyles.cellCommon }} title={service.status}>
                    {service.status}
                  </td>
                  <td style={{ ...columnStyles.count, ...columnStyles.cellCommon }} title={String(service.count)}>
                    {service.count}
                  </td>
                  <td style={{ ...columnStyles.user, ...columnStyles.cellCommon }} title={service.user}>
                    {service.user}
                  </td>
                  <td style={{ ...columnStyles.lastupdated, ...columnStyles.cellCommon }} title={service.lastupdated}>
                    {service.lastupdated}
                  </td>
                  <td style={{ ...columnStyles.uptime, ...columnStyles.cellCommon }} title={getUpTime(service.upAndRunning, service.status)}>
                    {getUpTime(service.upAndRunning, service.status)}
                  </td>
                  {role !== 'Guest' && (
                    <td style={{ ...columnStyles.actions, ...columnStyles.cellCommon }}>
                      <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', gap: '15px' }}>
                        {(permissions.canStartStopAll ||
                          (role === 'ApplicationUser' && assignedServices.includes(service.serviceName))) && (
                            <span
                              onClick={() => toggleStatus(service.serviceName, service.status)}
                              style={{ cursor: 'pointer' }}
                              title={service.status === 'Running' ? 'Stop Service' : 'Start Service'}
                            >
                              {service.status === 'Running' ? (
                                <FaStop size={18} color="orange" />
                              ) : (
                                <FaPlay size={18} color="green" />
                              )}
                            </span>
                          )}

                        {permissions.canDelete && (
                          <span
                            onClick={() => deleteService(service.serviceName)}
                            style={{ cursor: 'pointer' }}
                            title="Delete Service"
                          >
                            <MdDelete size={20} color="red" />
                          </span>
                        )}

                        {permissions.canDownload && (
                          <span
                            onClick={() => downloadXML(service.serviceName, service.port)}
                            style={{ cursor: 'pointer' }}
                            title={`Download`}
                          >
                            <IoIosCloudDownload size={20} color="blue" />
                          </span>
                        )}

                        {permissions.canRevert && (
                          <span
                            onClick={() => { if (service.canRevert) revertService(service.serviceName); }}
                            style={{ cursor: service.canRevert ? 'pointer' : 'not-allowed', opacity: 1 }}
                            title={service.canRevert ? 'Revert to previous version' : 'No previous version available'}
                            aria-disabled={!service.canRevert}
                          >
                            <GrRevert size={20} color={service.canRevert ? 'purple' : 'gray'} />
                          </span>
                        )}
                      </div>
                    </td>
                  )}
                </tr>
              ))
            ) : (
              <tr>
                <td colSpan={role === 'Guest' ? 7 : 8}>{messageType === 'error' ? 'There is an issue fetching services' : 'No service deployed yet'}</td>
              </tr>
            )}
          </tbody>
        </table>

        <div className='pagination-container'>
          <div className='total-count'>
            Total Services: {filteredServices.length}
            <span style={{ marginLeft: '20px' }}>
              Show{' '}
              <select
                value={servicesPerPage === filteredServices.length ? 'All' : servicesPerPage}
                onChange={(e) => {
                  const value = e.target.value === 'All' ? filteredServices.length : parseInt(e.target.value);
                  setServicesPerPage(value);
                  setCurrentPage(1);
                }}
              >
                <option value={15}>15</option>
                <option value={50}>50</option>
                <option value="All">All</option>
              </select>{' '}
              rows per page
            </span>
          </div>

          {servicesPerPage !== filteredServices.length && (
            <div className="pagination">
              <button onClick={() => paginate(currentPage - 1)} disabled={currentPage === 1}>Prev</button>
              {getVisiblePages().map((page, index) =>
                page === '...' ? (
                  <span
                    key={`ellipsis-${index}`}
                    style={{ padding: '6px 12px', fontWeight: 'bold', color: '#666', display: 'inline-block', textAlign: 'center', letterSpacing: '4px' }}
                  >
                    ...
                  </span>
                ) : (
                  <button
                    key={page}
                    className={currentPage === page ? 'active' : ''}
                    onClick={() => paginate(page)}
                  >
                    {page}
                  </button>
                )
              )}
              <button
                onClick={() => paginate(currentPage + 1)}
                disabled={
                  currentPage === Math.ceil(filteredServices.length / servicesPerPage) ||
                  filteredServices.length === 0
                }
              >
                Next
              </button>
            </div>
          )}
        </div>
      </div>

      {showModal && (
        <div className="modal">
          <div className="modal-content" style={{ maxWidth: modalContent.maxWidth || '500px' }}>
            <p dangerouslySetInnerHTML={{ __html: modalContent.message }} />
            <button onClick={modalContent.onConfirm}>Yes</button>
            <button onClick={modalContent.onCancel}>No</button>
          </div>
        </div>
      )}

      <ToastContainer position="top-right" autoClose={1000} hideProgressBar={false} closeButton={false} />
    </SidebarLayout>
  );
};

export default Dashboard;