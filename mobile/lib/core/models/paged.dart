/// A cursor-paginated slice with its follow-up cursor.
class Paged<T> {
  const Paged(this.items, this.nextCursor);

  final List<T> items;
  final String? nextCursor;

  bool get hasMore => nextCursor != null;

  Paged<T> append(Paged<T> next) => Paged([...items, ...next.items], next.nextCursor);
}
