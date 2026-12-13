import React, { useState, useEffect } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { open } from '@tauri-apps/plugin-dialog';
import {
  Folder,
  FolderOpen,
  Server,
  Plus,
  Pencil,
  Trash2,
  X,
  CheckCircle2,
  XCircle,
  RefreshCw,
  HardDrive,
  CloudUpload,
  CloudDownload,
  ShieldOff,
  Sparkles,
  Ban,
} from 'lucide-react';
import { Source, AppConfig, FolderSyncRule } from '../types';
import './FolderSyncModal.css';

interface FolderSyncModalProps {
  isOpen: boolean;
  onClose: () => void;
  onRefreshSources?: () => void;
}

function getFolderBasename(folderPath: string): string {
  const trimmed = folderPath.trim().replace(/[/\\]+$/, '');
  if (!trimmed) return '';
  const parts = trimmed.split(/[/\\]/);
  return parts[parts.length - 1] || trimmed;
}

export const FolderSyncModal: React.FC<FolderSyncModalProps> = ({
  isOpen,
  onClose,
  onRefreshSources,
}) => {
  const [activeTab, setActiveTab] = useState<'folders' | 'server'>('folders');
  const [sources, setSources] = useState<Source[]>([]);
  const [loadingSources, setLoadingSources] = useState(false);
  const [fullConfig, setFullConfig] = useState<AppConfig | null>(null);

  // Server settings
  const [endpoint, setEndpoint] = useState('http://localhost:8010');
  const [enabled, setEnabled] = useState(false);
  const [debounceMinutes, setDebounceMinutes] = useState(30);

  const [testStatus, setTestStatus] = useState<'idle' | 'testing' | 'success' | 'error'>('idle');
  const [testMessage, setTestMessage] = useState('');

  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  // Add / Edit folder sub-modal state
  const [folderEditorMode, setFolderEditorMode] = useState<null | 'add' | 'edit'>(null);
  const [editingSource, setEditingSource] = useState<Source | null>(null);
  const [editorPath, setEditorPath] = useState('');
  const [editorName, setEditorName] = useState('');
  const [editorNameTouched, setEditorNameTouched] = useState(false);
  const [editorError, setEditorError] = useState<string | null>(null);
  const [editorSubmitting, setEditorSubmitting] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setSaveError(null);
      setTestStatus('idle');
      setTestMessage('');
      setFolderEditorMode(null);
      setEditingSource(null);
      setEditorError(null);
      loadData();
    }
  }, [isOpen]);

  const loadData = async () => {
    setLoadingSources(true);
    try {
      const srcList = await invoke<Source[]>('get_all_sources');
      setSources(srcList || []);

      const config = await invoke<AppConfig>('get_sync_config');
      setFullConfig(config);
      if (config && config.server_sync) {
        setEndpoint(config.server_sync.endpoint || 'http://localhost:8010');
        setEnabled(config.server_sync.enabled ?? false);
        setDebounceMinutes(config.server_sync.debounce_minutes || 30);
      }
    } catch (err) {
      console.error('Failed to load folder & sync data:', err);
    } finally {
      setLoadingSources(false);
    }
  };

  const openAddFolderModal = () => {
    setFolderEditorMode('add');
    setEditingSource(null);
    setEditorPath('');
    setEditorName('');
    setEditorNameTouched(false);
    setEditorError(null);
  };

  const openEditFolderModal = (source: Source) => {
    const existingPath = source.path || '';
    const existingName = source.name || '';
    setFolderEditorMode('edit');
    setEditingSource(source);
    setEditorPath(existingPath);
    setEditorName(existingName);
    setEditorNameTouched(
      Boolean(existingName && existingName !== getFolderBasename(existingPath))
    );
    setEditorError(null);
  };

  const closeFolderEditor = () => {
    if (editorSubmitting) return;
    setFolderEditorMode(null);
    setEditingSource(null);
    setEditorError(null);
  };

  const handleEditorPathChange = (value: string) => {
    setEditorPath(value);
    setEditorError(null);
    if (!editorNameTouched) {
      setEditorName(getFolderBasename(value));
    }
  };

  const handleEditorNameChange = (value: string) => {
    setEditorName(value);
    setEditorNameTouched(value.trim().length > 0);
  };

  const handleBrowseFolder = async () => {
    try {
      const selected = await open({
        directory: true,
        multiple: false,
        defaultPath: editorPath.trim() || undefined,
      });
      if (selected && typeof selected === 'string') {
        setEditorPath(selected);
        setEditorError(null);
        if (!editorNameTouched || !editorName.trim()) {
          setEditorName(getFolderBasename(selected));
        }
      }
    } catch (err) {
      console.error('Failed to open folder picker:', err);
      setEditorError('Could not open folder picker. Enter a folder path directly.');
    }
  };

  const handleSubmitFolderEditor = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedPath = editorPath.trim();
    if (!trimmedPath) {
      setEditorError('Please specify a folder path.');
      return;
    }

    const trimmedName = editorName.trim();
    setEditorSubmitting(true);
    setEditorError(null);
    try {
      if (folderEditorMode === 'add') {
        await invoke<Source>('add_source', {
          path: trimmedPath,
          ...(trimmedName ? { name: trimmedName } : {}),
        });
      } else if (folderEditorMode === 'edit' && editingSource) {
        await invoke<Source>('update_source', {
          id: editingSource.id,
          path: trimmedPath,
          ...(trimmedName ? { name: trimmedName } : {}),
        });
      }
      await loadData();
      if (onRefreshSources) onRefreshSources();
      setFolderEditorMode(null);
      setEditingSource(null);
    } catch (err: any) {
      console.error('Failed to save source folder:', err);
      setEditorError(
        typeof err === 'string' ? err : err?.message || 'Failed to save folder.'
      );
    } finally {
      setEditorSubmitting(false);
    }
  };

  const handleUpdateSourceMode = async (
    source: Source,
    syncMode: 'push' | 'pull' | 'none'
  ) => {
    try {
      await invoke('update_source_sync_settings', {
        id: source.id,
        syncMode,
        serverPath: source.server_path || source.name,
        archivePrefix: source.archive_prefix || null,
        ratingEnabled: source.rating_enabled ?? true,
      });
      setSources(prev =>
        prev.map(s => (s.id === source.id ? { ...s, sync_mode: syncMode } : s))
      );
    } catch (err) {
      console.error('Failed to update source mode:', err);
    }
  };

  const handleUpdateRatingEnabled = async (
    source: Source,
    ratingEnabled: boolean
  ) => {
    try {
      await invoke('update_source_sync_settings', {
        id: source.id,
        syncMode: source.sync_mode || 'none',
        serverPath: source.server_path || source.name,
        archivePrefix: source.archive_prefix || null,
        ratingEnabled,
      });
      setSources(prev =>
        prev.map(s => (s.id === source.id ? { ...s, rating_enabled: ratingEnabled } : s))
      );
    } catch (err) {
      console.error('Failed to update source rating setting:', err);
    }
  };

  const handleDeleteSource = async (id: string) => {
    if (!confirm('Are you sure you want to remove this folder from DamRight?')) return;
    try {
      await invoke('delete_source', { id });
      setSources(prev => prev.filter(s => s.id !== id));
      if (onRefreshSources) onRefreshSources();
    } catch (err) {
      console.error('Failed to delete source:', err);
    }
  };

  const handleTestConnection = async () => {
    setTestStatus('testing');
    setTestMessage('Connecting to server...');
    try {
      const ok = await invoke<boolean>('test_server_config', {
        config: {
          endpoint,
          enabled,
          debounce_minutes: debounceMinutes,
          folder_rules: {},
        },
      });
      if (ok) {
        setTestStatus('success');
        setTestMessage('Connection successful!');
      } else {
        setTestStatus('error');
        setTestMessage('Server returned unreachable status.');
      }
    } catch (err: any) {
      setTestStatus('error');
      setTestMessage(`Connection failed: ${err.message || err}`);
    }
  };

  const handleSaveAndClose = async () => {
    setSaving(true);
    setSaveError(null);
    try {
      const folderRules: Record<string, FolderSyncRule> = {};
      for (const src of sources) {
        const trimmedSrcPath = (src.path || '').trim();
        if (!trimmedSrcPath) continue;
        let key = src.name || getFolderBasename(trimmedSrcPath) || trimmedSrcPath;
        if (folderRules[key]) {
          key = `${key}_${src.id.slice(0, 6)}`;
        }
        folderRules[key] = {
          mode: src.sync_mode || 'none',
          client_path: trimmedSrcPath,
          server_path: src.server_path || src.name || null,
          archive_prefix: src.archive_prefix || null,
        };
      }

      const updatedConfig: AppConfig = {
        server_sync: {
          endpoint,
          enabled,
          debounce_minutes: debounceMinutes,
          folder_rules: folderRules,
        },
        local: { web_port: fullConfig?.local?.web_port || 8010 },
      };
      await invoke('save_sync_config', { config: updatedConfig });
      setFullConfig(updatedConfig);
      onClose();
    } catch (err: any) {
      console.error('Failed to save sync config:', err);
      setSaveError(
        typeof err === 'string' ? err : err?.message || 'Failed to save settings.'
      );
    } finally {
      setSaving(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="folder-sync-overlay" onClick={onClose} data-testid="folder-sync-overlay">
      <div className="folder-sync-modal" onClick={e => e.stopPropagation()}>
        <div className="folder-sync-header">
          <div className="folder-sync-title">
            <HardDrive size={20} />
            <h2>Manage Library Folders & Home Server Sync</h2>
          </div>
          <button
            type="button"
            className="folder-sync-close"
            onClick={onClose}
            aria-label="Close Settings"
          >
            <X size={18} />
          </button>
        </div>

        <div className="folder-sync-tabs">
          <button
            type="button"
            className={`folder-sync-tab ${activeTab === 'folders' ? 'active' : ''}`}
            onClick={() => setActiveTab('folders')}
          >
            <Folder size={16} />
            Library Folders ({sources.length})
          </button>
          <button
            type="button"
            className={`folder-sync-tab ${activeTab === 'server' ? 'active' : ''}`}
            onClick={() => setActiveTab('server')}
          >
            <Server size={16} />
            Home Server Sync Settings
          </button>
        </div>

        <div className="folder-sync-body">
          {activeTab === 'folders' && (
            <div className="folder-sync-tab-content">
              <div className="folder-sync-toolbar">
                <p className="folder-sync-hint">
                  Configure local photo library folders and select backup / sync behavior for each folder.
                </p>
                <button
                  type="button"
                  className="folder-sync-btn primary"
                  onClick={openAddFolderModal}
                  data-testid="add-folder-btn"
                >
                  <Plus size={14} /> Add Folder
                </button>
              </div>

              {loadingSources ? (
                <div className="folder-sync-empty">Loading folders...</div>
              ) : sources.length === 0 ? (
                <div className="folder-sync-empty">
                  No folders added yet. Click "Add Folder" to index your media library.
                </div>
              ) : (
                <div className="folder-list">
                  {sources.map(source => (
                    <div
                      key={source.id}
                      className="folder-card"
                      data-testid={`folder-card-${source.id}`}
                    >
                      <div className="folder-card-main">
                        <div className="folder-card-name">
                          <Folder size={18} className="folder-icon" />
                          <div>
                            <strong>{source.name || 'Untitled Folder'}</strong>
                            <div className="folder-card-path">
                              {source.path || '(No path set)'}
                            </div>
                          </div>
                        </div>
                        <div className="folder-card-actions">
                          <button
                            type="button"
                            className="folder-edit-btn"
                            onClick={() => openEditFolderModal(source)}
                            title="Edit folder path"
                            aria-label={`Edit ${source.name || 'folder'}`}
                            data-testid={`edit-folder-btn-${source.id}`}
                          >
                            <Pencil size={14} />
                          </button>
                          <button
                            type="button"
                            className="folder-remove-btn"
                            onClick={() => handleDeleteSource(source.id)}
                            title="Remove folder from DamRight"
                            aria-label={`Remove ${source.name || 'folder'}`}
                            data-testid={`remove-folder-btn-${source.id}`}
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      </div>

                      <div className="folder-card-options">
                        <div className="folder-card-option-row">
                          <span className="mode-label">Sync Mode:</span>
                          <div className="mode-pills">
                            <button
                              type="button"
                              className={`mode-pill ${source.sync_mode === 'push' ? 'active push' : ''}`}
                              onClick={() => handleUpdateSourceMode(source, 'push')}
                              title="Backup local photos to server"
                            >
                              <CloudUpload size={12} /> Push (Backup)
                            </button>
                            <button
                              type="button"
                              className={`mode-pill ${source.sync_mode === 'pull' ? 'active pull' : ''}`}
                              onClick={() => handleUpdateSourceMode(source, 'pull')}
                              title="Download server Inbox photos to laptop"
                            >
                              <CloudDownload size={12} /> Pull (Inbox)
                            </button>
                            <button
                              type="button"
                              className={`mode-pill ${(!source.sync_mode || source.sync_mode === 'none') ? 'active none' : ''}`}
                              onClick={() => handleUpdateSourceMode(source, 'none')}
                              title="Index locally only, do not sync to server"
                            >
                              <ShieldOff size={12} /> Local Only
                            </button>
                          </div>
                        </div>

                        <div className="folder-card-option-row">
                          <span className="mode-label">Photo Rater:</span>
                          <div className="mode-pills">
                            <button
                              type="button"
                              className={`mode-pill ${source.rating_enabled !== false ? 'active rating-enabled' : ''}`}
                              onClick={() => handleUpdateRatingEnabled(source, true)}
                              title="Include photos in this folder in Photo Force Ranker"
                            >
                              <Sparkles size={12} /> Rankable
                            </button>
                            <button
                              type="button"
                              className={`mode-pill ${source.rating_enabled === false ? 'active rating-disabled' : ''}`}
                              onClick={() => handleUpdateRatingEnabled(source, false)}
                              title="Exclude photos in this folder from Photo Force Ranker"
                            >
                              <Ban size={12} /> Excluded
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {activeTab === 'server' && (
            <div className="folder-sync-tab-content">
              <div className="form-group toggle-group">
                <label className="toggle-label">
                  <input
                    type="checkbox"
                    checked={enabled}
                    onChange={e => setEnabled(e.target.checked)}
                  />
                  <span>Enable Home Server Background Backup</span>
                </label>
              </div>

              <div className="form-group">
                <label>Home Server Endpoint URL</label>
                <input
                  type="text"
                  value={endpoint}
                  onChange={e => setEndpoint(e.target.value)}
                  placeholder="http://localhost:8010"
                  className="folder-sync-input"
                />
              </div>

              <div className="form-group">
                <label>Auto-Sync Interval (minutes)</label>
                <input
                  type="number"
                  value={debounceMinutes}
                  onChange={e => setDebounceMinutes(Number(e.target.value))}
                  className="folder-sync-input"
                  min={1}
                />
              </div>

              <div className="connection-test-section">
                <button
                  type="button"
                  className="folder-sync-btn"
                  onClick={handleTestConnection}
                  disabled={testStatus === 'testing'}
                >
                  {testStatus === 'testing' ? (
                    <>
                      <RefreshCw size={14} className="spin" /> Testing...
                    </>
                  ) : (
                    'Test Server Connection'
                  )}
                </button>
                {testStatus === 'success' && (
                  <span className="test-badge success">
                    <CheckCircle2 size={14} /> {testMessage}
                  </span>
                )}
                {testStatus === 'error' && (
                  <span className="test-badge error">
                    <XCircle size={14} /> {testMessage}
                  </span>
                )}
              </div>
            </div>
          )}
        </div>

        <div className="folder-sync-footer">
          {saveError && (
            <span className="folder-sync-error-text" data-testid="folder-sync-save-error">
              {saveError}
            </span>
          )}
          <button
            type="button"
            className="folder-sync-btn primary"
            onClick={handleSaveAndClose}
            disabled={saving}
            data-testid="folder-sync-save-done-btn"
          >
            {saving ? 'Saving...' : 'Save & Done'}
          </button>
        </div>
      </div>

      {folderEditorMode !== null && (
        <div
          className="folder-editor-overlay"
          onClick={e => {
            e.stopPropagation();
            closeFolderEditor();
          }}
          data-testid="folder-editor-modal"
        >
          <div className="folder-editor-modal" onClick={e => e.stopPropagation()}>
            <div className="folder-sync-header">
              <div className="folder-sync-title">
                <FolderOpen size={18} />
                <h3>
                  {folderEditorMode === 'add'
                    ? 'Add Library Folder'
                    : 'Edit Library Folder'}
                </h3>
              </div>
              <button
                type="button"
                className="folder-sync-close"
                onClick={closeFolderEditor}
                disabled={editorSubmitting}
                aria-label="Close folder editor"
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleSubmitFolderEditor}>
              <div className="folder-editor-body">
                {editorError && (
                  <div className="folder-editor-error" data-testid="folder-editor-error">
                    <XCircle size={14} />
                    <span>{editorError}</span>
                  </div>
                )}

                <div className="form-group">
                  <label htmlFor="folder-editor-path">Folder Path</label>
                  <div className="folder-path-picker">
                    <input
                      id="folder-editor-path"
                      type="text"
                      value={editorPath}
                      onChange={e => handleEditorPathChange(e.target.value)}
                      placeholder="/path/to/your/photos"
                      className="folder-sync-input folder-path-input"
                      data-testid="folder-editor-path-input"
                      autoFocus
                      disabled={editorSubmitting}
                    />
                    <button
                      type="button"
                      className="folder-sync-btn"
                      onClick={handleBrowseFolder}
                      disabled={editorSubmitting}
                      data-testid="folder-editor-browse-btn"
                    >
                      <FolderOpen size={14} /> Browse...
                    </button>
                  </div>
                </div>

                <div className="form-group">
                  <label htmlFor="folder-editor-name">Display Name (optional)</label>
                  <input
                    id="folder-editor-name"
                    type="text"
                    value={editorName}
                    onChange={e => handleEditorNameChange(e.target.value)}
                    placeholder="Auto-filled from folder name"
                    className="folder-sync-input"
                    data-testid="folder-editor-name-input"
                    disabled={editorSubmitting}
                  />
                </div>
              </div>

              <div className="folder-sync-footer">
                <button
                  type="button"
                  className="folder-sync-btn"
                  onClick={closeFolderEditor}
                  disabled={editorSubmitting}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="folder-sync-btn primary"
                  disabled={editorSubmitting || !editorPath.trim()}
                  data-testid="folder-editor-submit-btn"
                >
                  {editorSubmitting
                    ? 'Saving...'
                    : folderEditorMode === 'add'
                      ? 'Add Folder'
                      : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
