import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { FolderSyncModal } from '../components/FolderSyncModal';
import { Source } from '../types';
import { invoke } from '@tauri-apps/api/core';
import { open } from '@tauri-apps/plugin-dialog';

vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(),
}));

vi.mock('@tauri-apps/plugin-dialog', () => ({
  open: vi.fn(),
}));

describe('FolderSyncModal', () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it('renders FolderSyncModal with sources and handles tab switching', async () => {
    (invoke as any).mockImplementation(async (cmd: string) => {
      if (cmd === 'get_all_sources') {
        return [
          { id: '1', path: '/Users/user/Pictures/Library', name: 'Library', sync_mode: 'push' },
          { id: '2', path: '/Users/user/Pictures/Inbox', name: 'Inbox', sync_mode: 'pull' },
        ];
      }
      if (cmd === 'get_sync_config') {
        return {
          server_sync: { endpoint: 'http://localhost:8010', enabled: true, debounce_minutes: 30 },
          local: { web_port: 8010 },
        };
      }
      return null;
    });

    render(<FolderSyncModal isOpen={true} onClose={() => {}} />);

    await waitFor(() => {
      expect(screen.getByText(/Manage Library Folders & Home Server Sync/i)).toBeInTheDocument();
      expect(screen.getByText('Library')).toBeInTheDocument();
      expect(screen.getByText('Inbox')).toBeInTheDocument();
    });

    // Switch to Server Settings tab
    const serverTab = screen.getByRole('button', { name: /Home Server Sync Settings/i });
    fireEvent.click(serverTab);

    expect(screen.getByDisplayValue('http://localhost:8010')).toBeInTheDocument();
  });

  it('handles sync mode toggles for folders', async () => {
    (invoke as any).mockImplementation(async (cmd: string) => {
      if (cmd === 'get_all_sources') {
        return [
          { id: '1', path: '/Users/user/Pictures/Library', name: 'Library', sync_mode: 'push' },
        ];
      }
      if (cmd === 'get_sync_config') {
        return { server_sync: { endpoint: 'http://localhost:8010', enabled: false, debounce_minutes: 30 }, local: { web_port: 8010 } };
      }
      if (cmd === 'update_source_sync_settings') return null;
      return null;
    });

    render(<FolderSyncModal isOpen={true} onClose={() => {}} />);

    await waitFor(() => {
      expect(screen.getByText('Library')).toBeInTheDocument();
    });

    const pullBtn = screen.getByRole('button', { name: /Pull \(Inbox\)/i });
    fireEvent.click(pullBtn);

    expect(invoke).toHaveBeenCalledWith('update_source_sync_settings', {
      id: '1',
      syncMode: 'pull',
      serverPath: 'Library',
      archivePrefix: null,
      ratingEnabled: true,
    });
  });

  it('handles rating eligibility toggles for folders', async () => {
    (invoke as any).mockImplementation(async (cmd: string) => {
      if (cmd === 'get_all_sources') {
        return [
          { id: '1', path: '/Users/user/Pictures/Library', name: 'Library', sync_mode: 'push', rating_enabled: true },
        ];
      }
      if (cmd === 'get_sync_config') {
        return { server_sync: { endpoint: 'http://localhost:8010', enabled: false, debounce_minutes: 30 }, local: { web_port: 8010 } };
      }
      if (cmd === 'update_source_sync_settings') return null;
      return null;
    });

    render(<FolderSyncModal isOpen={true} onClose={() => {}} />);

    await waitFor(() => {
      expect(screen.getByText('Library')).toBeInTheDocument();
    });

    const excludeBtn = screen.getByRole('button', { name: /Excluded/i });
    fireEvent.click(excludeBtn);

    expect(invoke).toHaveBeenCalledWith('update_source_sync_settings', {
      id: '1',
      syncMode: 'push',
      serverPath: 'Library',
      archivePrefix: null,
      ratingEnabled: false,
    });
  });

  it('opens Add Folder modal instead of adding an empty path, and supports browsing and submitting', async () => {
    const sources: Source[] = [
      { id: '1', path: '/Users/user/Pictures/Library', name: 'Library', sync_mode: 'push' },
    ];
    const onRefreshSources = vi.fn();
    (open as any).mockResolvedValue('/Users/user/Pictures/Trips');
    (invoke as any).mockImplementation(async (cmd: string, args: any) => {
      if (cmd === 'get_all_sources') return [...sources];
      if (cmd === 'get_sync_config') {
        return { server_sync: { endpoint: 'http://localhost:8010', enabled: false, debounce_minutes: 30 }, local: { web_port: 8010 } };
      }
      if (cmd === 'add_source') {
        const created: Source = { id: '2', path: args.path, name: args.name || 'Trips', sync_mode: 'none', rating_enabled: true };
        sources.push(created);
        return created;
      }
      return null;
    });

    render(<FolderSyncModal isOpen={true} onClose={() => {}} onRefreshSources={onRefreshSources} />);

    await waitFor(() => {
      expect(screen.getByText('Library')).toBeInTheDocument();
    });

    // Clicking Add Folder opens the modal and does NOT invoke add_source with an empty path
    fireEvent.click(screen.getByTestId('add-folder-btn'));
    expect(screen.getByTestId('folder-editor-modal')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Add Library Folder' })).toBeInTheDocument();
    expect(invoke).not.toHaveBeenCalledWith('add_source', expect.anything());
    expect(screen.getByTestId('folder-editor-submit-btn')).toBeDisabled();

    // Browse fills path and auto-populates display name
    fireEvent.click(screen.getByTestId('folder-editor-browse-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('folder-editor-path-input')).toHaveValue('/Users/user/Pictures/Trips');
      expect(screen.getByTestId('folder-editor-name-input')).toHaveValue('Trips');
    });

    // Submit adds the folder with the selected path
    fireEvent.click(screen.getByTestId('folder-editor-submit-btn'));

    await waitFor(() => {
      expect(invoke).toHaveBeenCalledWith('add_source', {
        path: '/Users/user/Pictures/Trips',
        name: 'Trips',
      });
      expect(onRefreshSources).toHaveBeenCalled();
      expect(screen.queryByTestId('folder-editor-modal')).not.toBeInTheDocument();
    });

    expect(screen.getByText('/Users/user/Pictures/Trips')).toBeInTheDocument();
  });

  it('allows editing an existing folder entry path and name via the Edit button', async () => {
    let sources: Source[] = [
      { id: '1', path: '/Users/user/Pictures/Library', name: 'Library', sync_mode: 'push' },
    ];
    const onRefreshSources = vi.fn();
    (invoke as any).mockImplementation(async (cmd: string, args: any) => {
      if (cmd === 'get_all_sources') return [...sources];
      if (cmd === 'get_sync_config') {
        return { server_sync: { endpoint: 'http://localhost:8010', enabled: false, debounce_minutes: 30 }, local: { web_port: 8010 } };
      }
      if (cmd === 'update_source') {
        sources = sources.map(s =>
          s.id === args.id ? { ...s, path: args.path, name: args.name || s.name } : s
        );
        return sources.find(s => s.id === args.id);
      }
      return null;
    });

    render(<FolderSyncModal isOpen={true} onClose={() => {}} onRefreshSources={onRefreshSources} />);

    await waitFor(() => {
      expect(screen.getByText('Library')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId('edit-folder-btn-1'));
    expect(screen.getByTestId('folder-editor-modal')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Edit Library Folder' })).toBeInTheDocument();
    expect(screen.getByTestId('folder-editor-path-input')).toHaveValue('/Users/user/Pictures/Library');
    expect(screen.getByTestId('folder-editor-name-input')).toHaveValue('Library');

    fireEvent.change(screen.getByTestId('folder-editor-path-input'), {
      target: { value: '/Volumes/NAS/Photos' },
    });
    fireEvent.change(screen.getByTestId('folder-editor-name-input'), {
      target: { value: 'NAS Photos' },
    });

    fireEvent.click(screen.getByTestId('folder-editor-submit-btn'));

    await waitFor(() => {
      expect(invoke).toHaveBeenCalledWith('update_source', {
        id: '1',
        path: '/Volumes/NAS/Photos',
        name: 'NAS Photos',
      });
      expect(onRefreshSources).toHaveBeenCalled();
      expect(screen.queryByTestId('folder-editor-modal')).not.toBeInTheDocument();
    });

    expect(screen.getByText('NAS Photos')).toBeInTheDocument();
    expect(screen.getByText('/Volumes/NAS/Photos')).toBeInTheDocument();
  });

  it('shows only Save & Done in the footer (no Sync Now) and saves settings without triggering sync', async () => {
    const onClose = vi.fn();
    (invoke as any).mockImplementation(async (cmd: string) => {
      if (cmd === 'get_all_sources') {
        return [
          { id: '1', path: '/Users/user/Pictures/Library', name: 'Library', sync_mode: 'push' },
        ];
      }
      if (cmd === 'get_sync_config') {
        return {
          server_sync: { endpoint: 'http://localhost:8010', enabled: true, debounce_minutes: 30 },
          local: { web_port: 8010 },
        };
      }
      if (cmd === 'save_sync_config') return null;
      return null;
    });

    render(<FolderSyncModal isOpen={true} onClose={onClose} />);

    await waitFor(() => {
      expect(screen.getByText('Library')).toBeInTheDocument();
    });

    // Even when sync is enabled, there must be no Sync Now button in the Settings dialog
    expect(screen.queryByRole('button', { name: /Sync Now/i })).not.toBeInTheDocument();
    const saveDoneBtn = screen.getByTestId('folder-sync-save-done-btn');
    expect(saveDoneBtn).toHaveTextContent('Save & Done');

    // Update endpoint on Server tab and click Save & Done
    fireEvent.click(screen.getByRole('button', { name: /Home Server Sync Settings/i }));
    fireEvent.change(screen.getByDisplayValue('http://localhost:8010'), {
      target: { value: 'http://192.168.1.50:8010' },
    });

    fireEvent.click(saveDoneBtn);

    await waitFor(() => {
      expect(invoke).toHaveBeenCalledWith('save_sync_config', {
        config: expect.objectContaining({
          server_sync: expect.objectContaining({
            endpoint: 'http://192.168.1.50:8010',
            enabled: true,
            debounce_minutes: 30,
          }),
        }),
      });
      expect(onClose).toHaveBeenCalled();
    });

    expect(invoke).not.toHaveBeenCalledWith('trigger_sync_now');
    expect(invoke).not.toHaveBeenCalledWith('trigger_sync_now', expect.anything());
  });
});
