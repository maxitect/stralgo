"""The catalogue's vectors and the features made of them."""

from collections.abc import Callable

import numpy as np
import psycopg
from sklearn.decomposition import PCA

# The title ids and their vectors, one row for each, of one embedding model alone (SPEC §4.6)
Reader = Callable[[str], tuple[list[str], np.ndarray]]
# Changes when the vectors of an embedding model do
Stamp = Callable[[str], str]


def database_stamp(url: str) -> Stamp:
    def stamp(embedding_model: str) -> str:
        with psycopg.connect(url) as connection:
            connection.read_only = True
            found = connection.execute(
                "select md5(coalesce(string_agg(title_id || document_hash, ',' order by title_id), ''))"
                " from title_embeddings where model_id = %s",
                (embedding_model,),
            ).fetchone()
        return found[0]

    return stamp


def database_reader(url: str) -> Reader:
    def read(embedding_model: str) -> tuple[list[str], np.ndarray]:
        with psycopg.connect(url) as connection:
            connection.read_only = True
            found = connection.execute(
                "select title_id, embedding::real[] from title_embeddings where model_id = %s", (embedding_model,)
            ).fetchall()
        return [title for title, _ in found], np.array([vector for _, vector in found], dtype=np.float32)

    return read


class Catalogue:
    """The unit vectors of one embedding model, and their principal components once for each number of them."""

    def __init__(self, ids: list[str], vectors: np.ndarray):
        order = sorted(range(len(ids)), key=ids.__getitem__)
        self.at = {ids[index]: place for place, index in enumerate(order)}
        unit = vectors[order] if order else np.empty((0, 0), dtype=np.float32)
        if order:
            lengths = np.linalg.norm(unit, axis=1, keepdims=True)
            unit = unit / np.where(lengths == 0, 1, lengths)
        self.unit = unit
        self._reduced: dict[int, np.ndarray] = {}

    @property
    def size(self) -> int:
        """The most features there can be."""
        return min(self.unit.shape)

    def features(self, dimensions: int) -> np.ndarray:
        """The unit vectors for 0, else their first principal components, from a full decomposition with no label."""
        if dimensions == 0:
            return self.unit
        if dimensions not in self._reduced:
            reduced = PCA(n_components=dimensions, svd_solver="full").fit_transform(self.unit)
            self._reduced[dimensions] = reduced.astype(np.float32)
        return self._reduced[dimensions]
