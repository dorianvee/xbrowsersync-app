import '../../../../../test/mock-angular';

// The polyfill refuses to load outside a browser extension, and these tests only
// exercise pure node selection logic that never touches the browser APIs
jest.mock('webextension-polyfill', () => ({
  __esModule: true,
  default: { bookmarks: {} }
}));

// eslint-disable-next-line import/first
import { ChromiumBookmarkService } from './chromium-bookmark.service';

describe('ChromiumBookmarkService', () => {
  const bookmarkSvc = Object.create(ChromiumBookmarkService.prototype) as ChromiumBookmarkService;
  bookmarkSvc.otherBookmarksNodeId = '2';
  bookmarkSvc.toolbarBookmarksNodeId = '1';

  const node = (props: any) => props;

  describe('findRootContainerNode', () => {
    test('finds the permanent folders by their historical node ids', () => {
      const children = [
        node({ id: '1', title: 'Bookmarks bar', folderType: 'bookmarks-bar' }),
        node({ id: '2', title: 'Other bookmarks', folderType: 'other' })
      ];

      expect(bookmarkSvc.findRootContainerNode(children, 'other', '2').id).toBe('2');
      expect(bookmarkSvc.findRootContainerNode(children, 'bookmarks-bar', '1').id).toBe('1');
    });

    test('falls back to folderType when the historical ids are absent', () => {
      // Shape seen on profiles where the classic '1'/'2' ids are not present
      const children = [
        node({ id: '7', title: 'Bookmarks bar', folderType: 'bookmarks-bar' }),
        node({ id: '8', title: 'Other bookmarks', folderType: 'other' })
      ];

      expect(bookmarkSvc.findRootContainerNode(children, 'other', '2').id).toBe('8');
      expect(bookmarkSvc.findRootContainerNode(children, 'bookmarks-bar', '1').id).toBe('7');
    });

    test('prefers the local folder over the account copy when both exist', () => {
      const children = [
        node({ id: '20', title: 'Other bookmarks', folderType: 'other', syncing: true }),
        node({ id: '21', title: 'Other bookmarks', folderType: 'other', syncing: false })
      ];

      expect(bookmarkSvc.findRootContainerNode(children, 'other', '2').id).toBe('21');
    });

    test('still returns a node when duplicates carry no syncing flag', () => {
      const children = [
        node({ id: '30', title: 'Other bookmarks', folderType: 'other' }),
        node({ id: '31', title: 'Other bookmarks', folderType: 'other' })
      ];

      expect(bookmarkSvc.findRootContainerNode(children, 'other', '2').id).toBe('30');
    });

    test('returns undefined when the folder genuinely is not there', () => {
      const children = [node({ id: '1', title: 'Bookmarks bar', folderType: 'bookmarks-bar' })];

      expect(bookmarkSvc.findRootContainerNode(children, 'other', '2')).toBeUndefined();
    });

    test('tolerates a root with no children', () => {
      expect(bookmarkSvc.findRootContainerNode(undefined, 'other', '2')).toBeUndefined();
      expect(bookmarkSvc.findRootContainerNode([], 'other', '2')).toBeUndefined();
    });
  });
});
