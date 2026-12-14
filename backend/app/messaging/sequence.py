from uuid import UUID


class SequenceManager:
    def __init__(self):
        self._sequences: dict[UUID, int] = {}

    def next(self, conversation_id: UUID) -> int:
        sequence = self._sequences.get(conversation_id, 0) + 1
        self._sequences[conversation_id] = sequence

        return sequence


sequence_manager = SequenceManager()